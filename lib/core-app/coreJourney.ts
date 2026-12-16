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
