import { LEAGUE_SCOPED_SECTIONS } from './leagueDestinations'

const destinations = [
  ['overview', ['home', 'matchup', 'live', 'standings', 'war-room']],
  ['team', ['my-team', 'defense-hub', 'devy-league', 'keepers']],
  ['market', ['waivers', 'trades', 'players', 'season-outlook']],
  ['league', ['league-settings', 'commissioner', 'schedule', 'draft-hq']],
] as const

/** Work from the shell's already gated links. Never invent a league capability. */
export function leagueSections<T extends { key: string }>(sections: readonly { id: string; items: T[] }[]) {
  const items = sections.filter(s => LEAGUE_SCOPED_SECTIONS.has(s.id)).flatMap(s => s.items)
  const byKey = new Map(items.map(item => [item.key, item]))
  return destinations.map(([id, keys]) => {
    const links = keys.flatMap(key => {
      const item = byKey.get(key)
      byKey.delete(key)
      return item ? [item] : []
    })
    if (id === 'league') links.push(...byKey.values())
    return { id, links }
  }).filter(group => group.links.length)
}

export type Review = { leagueId: string; name: string; kind: 'lineup' | 'offer' }
export const reviewKey = (task: Review) => JSON.stringify([task.leagueId, task.kind])
export const reviewHref = (task: Review) =>
  '/core/' + (task.kind === 'lineup' ? 'my-team' : 'trades') + '?league=' + encodeURIComponent(task.leagueId) + '&review=' + task.kind

/** One review per league and category, even when several slots or offers need attention. */
export function buildReviews(leagues: readonly {id: string; name: string}[], lineup?: string[] | null, offers?: string[]) {
  const names = new Map(leagues.map(l => [l.id, l.name]))
  const tasks: Review[] = []
  for (const kind of ['lineup', 'offer'] as const) {
    for (const id of new Set(kind === 'lineup' ? lineup : offers)) {
      const name = names.get(id)
      if (name) tasks.push({ leagueId: id, name, kind })
    }
  }
  return tasks
}

export const VERIFIED_SWAP = 'af:verified-lineup-swap'
