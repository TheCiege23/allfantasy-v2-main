import 'server-only'

/**
 * `@chimmy devy rankings [position]` in league chat: the best college players this league can draft, from the same list as
 * its draft board (lib/draft-room/collegeDraftPlayers.ts), so chat and board cannot name different players.
 *
 * The reply used to come from a model given the old `DevyLeague` stash. Today's leagues have none, so it was asked to rank
 * an empty list and could name anyone.
 */
import { prisma } from '@/lib/prisma'
import { collegeDraftPlayerQuery } from '@/lib/draft-room/collegeDraftPlayers'
import { devyProLeague } from './types'

const SHOWN = 10

/** College guards and forwards are stored as G and F. */
const STORED_AS: Record<string, string> = { PG: 'G', SG: 'G', SF: 'F', PF: 'F' }

/** A position named anywhere in the question: "devy rankings for WRs". */
function positionIn(question: string): string | null {
  const named = question.match(/\b(QB|RB|WR|TE|PG|SG|SF|PF|G|F|C)s?\b/i)?.[1]?.toUpperCase()
  return named ? (STORED_AS[named] ?? named) : null
}

/** The reply, or null when the league has no college players to rank. */
export async function prospectRankingAnswer(leagueId: string, question: string): Promise<string | null> {
  const position = positionIn(question)
  const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { sport: true, settings: true } })
  if (!league) return null
  // A college football league has no separate college list, so it is asked for as its pro league.
  const query = await collegeDraftPlayerQuery({ sport: devyProLeague(league.sport), settings: league.settings }, null)
  if (!query) return null
  const basketball = query.where.sport === 'NCAAB'
  const players = await prisma.devyPlayer.findMany({
    where: {
      ...query.where,
      // Only players somebody ranked: the rest of the board has no order to report.
      ...(basketball ? { recruitingRanking: { not: null } } : { devyAdp: { not: null } }),
      ...(position ? { position } : {}),
    },
    orderBy: query.orderBy,
    take: SHOWN,
    select: { name: true, position: true, school: true },
  })
  const group = position ? ` (${position})` : ''
  if (!players.length) return position ? `No ranked college players at ${position} in this league's pool.` : null
  return [
    `${basketball ? '🏀' : '🏈'} Devy rankings${group}, by ${basketball ? 'recruiting rank' : 'average devy draft position'}`,
    ...players.map((p, i) => `${i + 1}. ${p.name} (${p.position}, ${p.school})`),
  ].join('\n')
}
