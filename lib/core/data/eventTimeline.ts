import { prisma } from '@/lib/prisma'
import type { DataFeeds, DataWindow } from './feeds'

/** Keep the provider's event clock separate from when AllFantasy could first use a fact.
 * Feed observations are never claims about when an injury or lineup change first occurred.
 */
type EventRecord = {
  version: 1
  sport: string
  type: 'status' | 'depth_chart' | 'injury' | 'news'
  player: string | null
  team: string | null
  observedAt: string
  occurredAt: string | null
  source: string
  sourceUrl: string | null
  payload: unknown
}

export async function eventTimeline(feeds: Pick<DataFeeds, 'injuries' | 'news' | 'depthCharts'>,
  window: DataWindow, provider: string, playerIds: string[], teams: string[]): Promise<EventRecord[]> {
  const { sport, asOf } = window
  const [statuses, injuries, depth, news] = await Promise.all([
    prisma.playerStatusEvent.findMany({
      where: { sport, source: provider, externalId: { in: playerIds }, detectedAt: { lte: asOf } },
      orderBy: [{ detectedAt: 'desc' }, { id: 'desc' }], take: 200,
      select: { externalId: true, teamAbbrev: true, detectedAt: true, newStatus: true, previousStatus: true,
        statusReason: true, source: true, sourceUrl: true },
    }),
    feeds.injuries(window, playerIds), feeds.depthCharts(window, teams), feeds.news(window, playerIds),
  ])
  const records: EventRecord[] = []
  function add(type: EventRecord['type'], source: string, player: string | null, team: string | null,
    observed: Date, occurred: Date | null, payload: unknown, sourceUrl: string | null = null) {
    if (source !== provider || !(observed <= asOf) || (occurred && !(occurred <= asOf))) return
    if (player ? !playerIds.includes(player) : !team || !teams.includes(team)) return
    records.push({ version: 1, sport, type, player, team, observedAt: observed.toISOString(),
      occurredAt: occurred?.toISOString() ?? null, source, sourceUrl, payload })
  }
  for (const s of statuses) add('status', s.source, s.externalId, s.teamAbbrev, s.detectedAt, null,
    { from: s.previousStatus, to: s.newStatus, reason: s.statusReason }, s.sourceUrl)
  for (const i of injuries) add('injury', i.source, i.playerId, null,
    new Date(Math.max(+i.updatedAt, +i.fetchedAt)), i.date, { status: i.status })
  for (const d of depth) add('depth_chart', d.source, null, d.team,
    new Date(Math.max(+d.updatedAt, +d.fetchedAt)), null, { position: d.position, players: d.players })
  for (const n of news) add('news', n.source, n.playerId, null, n.createdAt, n.publishedAt, { headline: n.headline })
  return records.sort((a,b) => b.observedAt.localeCompare(a.observedAt))
}
