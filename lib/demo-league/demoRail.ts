import type { DemoRailItem } from '@/components/demo-league/DemoCoreShell'
import { FORMAT_DEMO_META, getFormatDemo } from './formats/registry'

/**
 * The demo frame's league rail: the live demo league first, then one example league per league type.
 * Built on the server (the layout passes it down) so the format registry and its sample generators
 * never ship in the client bundle.
 */
export function demoRailItems(): DemoRailItem[] {
  return [
    // The live demo league is a dynasty league.
    { href: '/demo', name: 'AllFantasy Demo League', image: null, mark: 'AF', theme: 'dynasty' },
    // The redraft league's own screens on sample data (2026-11-28): draft day, draft room, league, players, trades, news, dues.
    { href: '/demo/redraft', name: 'Redraft league', image: null, mark: 'RD', theme: 'redraft' },
    // The redraft example is the league above, not a second rail entry: /demo/formats/redraft redirects
    // to /demo/redraft (next.config.js).
    ...FORMAT_DEMO_META.filter((f) => f.id !== 'redraft').map((f) => ({
      href: `/demo/formats/${f.id}`,
      name: `${f.title} example`,
      image: f.poster,
      mark: f.title.slice(0, 2).toUpperCase(),
      theme: getFormatDemo(f.id)?.view.settings.isDynasty ? ('dynasty' as const) : ('redraft' as const),
    })),
  ]
}
