/** League page Commissioner tab with a stable destination for evidence and action links. */
export function commissionerHubHref(leagueId: string, section?: string) {
  return '/league/' + encodeURIComponent(leagueId) + '?view=commissioner' + (section ? '#' + section : '')
}

/**
 * On the Commissioner Hub, a link to the hub's own address is a jump to one of its sections: keep only the
 * `#ch-…`, and draw it as a plain `<a>`.
 *
 * 🛑 A `#` ON THE SAME PAGE IS NEVER A `<Link>`. Next records the hash as the page's address, and from then on
 * every `router.refresh()` builds the whole page twice at once (Next 15.5, measured 2026-12-26). It also fires
 * no `hashchange`, so `HubFoldOpener` leaves the section folded.
 */
export function hubJump(href: string, leagueId: string): string {
  const own = '/core/commissioner?league=' + encodeURIComponent(leagueId)
  return href.startsWith(own + '#') ? href.slice(own.length) : href
}
