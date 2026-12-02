/**
 * The commissioner tools that lived only on /core/commissioner?league=X (components/core-app/screens/CommissionerHub),
 * opened in place on the shared Settings page's Commissioner Hub since 2026-12-02 (`league-ops:<view>`,
 * hub/LeagueOpsEditor). Plain module, not a client one, so a server route or test can read it.
 *
 * Which views a league gets mirrors where the old screen drew each tool, so nothing appears that cannot work:
 * the lineup and roster autopilot is an AllFantasy-run league's; lineup integrity reads kickoff captures that only
 * exist for AllFantasy, Sleeper and ESPN leagues; the weekly recap runs for AllFantasy and Sleeper leagues.
 */
export const LEAGUE_OPS_VIEWS = ['autopilot', 'deadlines', 'integrity', 'recap', 'listing', 'disputes', 'rollover'] as const
export type LeagueOpsView = (typeof LEAGUE_OPS_VIEWS)[number]

export function leagueOpsView(v: string | null | undefined): LeagueOpsView {
  return (LEAGUE_OPS_VIEWS as readonly string[]).includes(String(v)) ? (v as LeagueOpsView) : 'deadlines'
}

/** The views this league's Commissioner Hub lists. `importedFrom` is the host label ("Sleeper"), null for AllFantasy. */
export function leagueOpsViewsFor(importedFrom: string | null | undefined): LeagueOpsView[] {
  const host = String(importedFrom ?? '').toLowerCase()
  const native = !host
  return LEAGUE_OPS_VIEWS.filter((v) => {
    if (v === 'autopilot' || v === 'rollover') return native
    if (v === 'integrity') return native || host === 'sleeper' || host === 'espn'
    if (v === 'recap') return native || host === 'sleeper'
    return true
  })
}
