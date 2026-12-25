import { notFound } from 'next/navigation'
import { HubPreviewClient } from './HubPreviewClient'

/**
 * Dev-only preview of the League Settings hub, rendered from fixtures through the real
 * view-model builders. 404s in production. `?type=guillotine&role=manager&tab=record`.
 * `&sport=NBA|MLB|NHL|SOCCER` swaps in that sport's default scoring and roster.
 * `&frame=1` draws it inside the league page's own frame, with the chat bubble (scrolling and sticky bars).
 * `&inline=1&panel=roster` opens that editor at the top of its tab.
 * `&source=native` uses the scoring keys AF-created leagues store and team highs read from results.
 */
export default async function LeagueSettingsHubPreviewPage(props: {
  searchParams?: Promise<{ type?: string; role?: string; tab?: string; source?: string; sport?: string; inline?: string; setup?: string; imported?: string; skin?: string; frame?: string; panel?: string }>
}) {
  if (process.env.NODE_ENV === 'production') notFound()
  const sp = (await props.searchParams) ?? {}
  return <HubPreviewClient type={sp.type ?? 'redraft'} role={sp.role === 'manager' ? 'manager' : 'commish'} tab={sp.tab ?? 'setup'} native={sp.source === 'native'} sport={(sp.sport ?? 'NFL').toUpperCase()} inline={sp.inline === '1'} setup={sp.setup === '1'} importedFrom={sp.imported ?? null} skin={sp.skin ?? null} frame={sp.frame === '1'} panel={sp.panel ?? null} />
}
