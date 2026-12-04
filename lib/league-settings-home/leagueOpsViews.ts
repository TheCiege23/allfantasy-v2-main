/**
 * The commissioner tools that lived only on /core/commissioner?league=X (components/core-app/screens/CommissionerHub),
 * opened in place on the shared Settings page's Commissioner Hub since 2026-12-02 (`league-ops:<view>`,
 * hub/LeagueOpsEditor). Plain module, not a client one, so a server route or test can read it.
 *
 * Which views a league gets mirrors where the old screen drew each tool, so nothing appears that cannot work:
 * the lineup and roster autopilot is an AllFantasy-run league's; lineup integrity reads kickoff captures that only
 * exist for AllFantasy, Sleeper and ESPN leagues; the weekly recap runs for AllFantasy and Sleeper leagues.
 */
import type { CommissionerFormatTemplate, CommissionerHubData } from '@/lib/core-app/commissionerHub'
import type { CoreDepthAccess } from '@/lib/core-app/coreDepthAccess'

/** The editors' own data, as /api/leagues/[id]/commissioner-hub returns it (`extras`). */
export type LeagueOpsData = {
  recipes: CommissionerHubData['recipes'] | null
  publicStandings: { enabled: boolean; url: string } | null
  formatTemplate: CommissionerFormatTemplate | null
  waiverBudget: { value: number | null; settableHere: boolean } | null
  /** Commissioner depth: automations sit behind it, as they did on the old screen. Null loads everything. */
  depth: CoreDepthAccess | null
}

export function opsExtrasOf(d: LeagueOpsData | null | undefined): LeagueOpsExtras | null {
  if (!d) return null
  return { hasRecipes: Boolean(d.recipes), hasTemplate: Boolean(d.formatTemplate), budgetSettable: Boolean(d.waiverBudget?.settableHere) }
}

export const LEAGUE_OPS_VIEWS = [
  'autopilot', 'automations', 'deadlines', 'integrity', 'recap', 'budget', 'public', 'template', 'listing', 'disputes', 'rollover',
] as const
export type LeagueOpsView = (typeof LEAGUE_OPS_VIEWS)[number]

export function leagueOpsView(v: string | null | undefined): LeagueOpsView {
  return (LEAGUE_OPS_VIEWS as readonly string[]).includes(String(v)) ? (v as LeagueOpsView) : 'deadlines'
}

/**
 * What the Commissioner Hub's queue read (/api/leagues/[id]/commissioner-hub `extras`) says about the editors that
 * need server data: recipes, public standings, the format template and the waiver budget. Until it arrives those rows
 * are not listed, rather than listed and empty.
 */
export type LeagueOpsExtras = {
  hasRecipes: boolean
  hasTemplate: boolean
  /** Only a platform whose import records no budget (Fantrax, Yahoo) sets it here. */
  budgetSettable: boolean
}

/** The views this league's Commissioner Hub lists. `importedFrom` is the host label ("Sleeper"), null for AllFantasy. */
export function leagueOpsViewsFor(importedFrom: string | null | undefined, extras: LeagueOpsExtras | null = null): LeagueOpsView[] {
  const host = String(importedFrom ?? '').toLowerCase()
  const native = !host
  return LEAGUE_OPS_VIEWS.filter((v) => {
    if (v === 'automations') return Boolean(extras?.hasRecipes)
    if (v === 'public') return Boolean(extras)
    if (v === 'template') return Boolean(extras?.hasTemplate)
    if (v === 'budget') return Boolean(extras?.budgetSettable)
    if (v === 'autopilot' || v === 'rollover') return native
    if (v === 'integrity') return native || host === 'sleeper' || host === 'espn'
    if (v === 'recap') return native || host === 'sleeper'
    return true
  })
}
