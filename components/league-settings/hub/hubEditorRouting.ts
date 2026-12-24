import type { SettingsSubPageId } from '@/lib/league-settings-home/buildLeagueSettingsHome'
import type { HubTabId } from './LeagueSettingsHubView'

/**
 * Which hub tab an editor belongs on, for an editor asked for from OUTSIDE the hub (the header gear, an old
 * `?settingsPanel=` link, the draft room's "fix it" button). Since 2026-12-01 those open the editor in a card at the
 * top of this tab instead of the old full-screen settings center. Rules are League Setup, people are Members, the
 * league's past is the Record Book, and running the league is the Commissioner Hub.
 */
export function hubTabForSubPage(id: SettingsSubPageId | null): HubTabId {
  switch (id) {
    case 'my-team':
      return 'my'
    case 'members':
    case 'team-settings':
    case 'co-commissioners':
    case 'invite':
      return 'members'
    case 'previous-leagues':
      return 'record'
    case 'ai':
    case 'commissioner-tools':
    case 'dues':
    case 'settings-lock':
    case 'score-adjustments':
    case 'zombie-tools':
    case 'tournament-rules':
      return 'hub'
    default:
      // general, skin, format, roster, scoring, draft, waivers, trades, af-options, playoffs, divisions, the format
      // pages, delete-league — and null (open Settings with no editor).
      return 'setup'
  }
}
