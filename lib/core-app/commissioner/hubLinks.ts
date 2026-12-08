/** League page Commissioner tab with a stable destination for evidence and action links. */
export function commissionerHubHref(leagueId: string, section?: string) {
  return '/league/' + encodeURIComponent(leagueId) + '?view=commissioner' + (section ? '#' + section : '')
}
