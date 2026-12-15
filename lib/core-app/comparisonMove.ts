import type { PlayerLeagueView } from './playerLeagueView'
import type { PlayerDetail } from './playerFinder'
import { playerRef } from './playerRef'

type Player = Pick<PlayerDetail['player'], 'sport' | 'name' | 'externalId' | 'source' | 'sleeperId'>
type Destination = 'my-team' | 'waivers' | 'trades'
const routes = { yours: 'my-team', 'free-agent': 'waivers', other: 'trades' } as const
const usable = (id?: string | null): id is string => Boolean(id && /^[a-zA-Z0-9_-]{1,64}$/.test(id))
const ref = (p: Player) => playerRef(p.sport, p.externalId, p.source)

export function comparisonMove(a: Player, b: Player, side: 'a' | 'b', view: PlayerLeagueView | null,
  peer: PlayerLeagueView | null, query: string, sport?: string | null) {
  const [target, other] = side === 'a' ? [a, b] : [b, a]
  if (!view || view.ownership.kind === 'unknown' || !usable(target.sleeperId) || target.sport !== other.sport) return null
  const route = routes[view.ownership.kind]
  const params = new URLSearchParams({
    league: view.leagueId, move: route, player: target.sleeperId, focusName: target.name,
    left: ref(a), right: ref(b), pairQuery: query,
  })
  if (sport) params.set('pairSport', sport)
  if (peer?.leagueId === view.leagueId && peer.ownership.kind === 'yours' &&
      usable(other.sleeperId) && other.sleeperId !== target.sleeperId && route !== 'waivers') {
    params.set('teammate', other.sleeperId)
  }
  return { route, href: '/core/' + route + '?' + params.toString() }
}

export type ComparisonIntent = { league: string; player: string; name: string; teammate: string | null; back: string }

// Only reconstruct an internal Player Finder URL. A link never supplies a trade
// asset, roster owner, availability decision or submission instruction.
export function readComparisonMove(sp: Record<string, string | string[] | undefined>, route: Destination,
  league: string): ComparisonIntent | null {
  const { left, right, player, focusName, teammate, pairQuery, pairSport } = sp
  if (sp.move !== route || !league || sp.league !== league ||
      typeof player !== 'string' || !usable(player) || typeof focusName !== 'string' || !focusName.trim() ||
      typeof left !== 'string' || typeof right !== 'string' || !left || !right || left === right) return null
  const params = new URLSearchParams({ league, player: left, vs: right })
  if (typeof pairQuery === 'string' && pairQuery) params.set('q', pairQuery)
  if (typeof pairSport === 'string' && pairSport) params.set('sport', pairSport)
  if (teammate != null && (typeof teammate !== 'string' || !usable(teammate) || teammate === player)) return null
  return { league, player, name: focusName.slice(0,100), teammate: teammate ?? null, back: '/core/players?' + params.toString() }
}

type Team<P> = { rosterId: string; players: P[] }
export function resolveComparisonTrade<P extends { id: string; name: string }>(
  move: ComparisonIntent, rosters: Team<P>[], mine: string | null,
) {
  if (!mine || !rosters.some(r => r.rosterId === mine)) return null
  const match = (id: string) => {
    const hits = rosters.flatMap(team => team.players.filter(p => p.id === id).map(player => ({ team, player })))
    return hits.length === 1 ? hits[0] : null
  }
  const incoming = match(move.player)
  if (!incoming || incoming.team.rosterId === mine || !incoming.team.rosterId) return null
  const outgoing = move.teammate ? match(move.teammate) : null
  if (move.teammate && outgoing?.team.rosterId !== mine) return null
  return { partner: incoming.team.rosterId, receive: incoming.player, give: outgoing?.player ?? null }
}
