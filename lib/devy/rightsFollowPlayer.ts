import type { Prisma } from '@prisma/client'

import { isC2CVariant } from '@/lib/c2c/campusLineup'
import { DEVY_LIFECYCLE_STATE } from './types'
import { isDevyWorkspaceLeague } from './workspaceTab'

type RightsDb = { devyRights: Pick<Prisma.TransactionClient['devyRights'], 'findMany' | 'deleteMany' | 'updateMany'> }
type LeagueShape = { leagueType?: string | null; leagueVariant?: string | null }

/** Over: he was promoted, or the right ran out. The row is a record of that, and stays with the team it names. */
const ENDED: string[] = [DEVY_LIFECYCLE_STATE.PROMOTED_TO_PRO, DEVY_LIFECYCLE_STATE.RIGHTS_EXPIRED]

const holdsRights = (league: LeagueShape) =>
  isDevyWorkspaceLeague(league) || isC2CVariant(league.leagueVariant) || String(league.leagueType ?? '').trim().toLowerCase() === 'c2c'

/**
 * The right to promote a college player belongs to the team that has him.
 *
 * 🛑 IT STAYED WITH THE TEAM THAT DRAFTED HIM (2026-12-27). `DevyRights.rosterId` was written at the draft and by
 * nothing else, so after a trade his new team held him while his old team was told he was ready, and was the only one
 * able to promote him. Every native roster move goes through `planRedraftRosterMoveWrites`, which calls this, so a
 * trade, the reversal of a trade and any other move onto a team all take his right along.
 *
 * Returns lazy writes, for the same reason that function does.
 */
export async function planRightsMoves(
  db: RightsDb,
  league: LeagueShape,
  input: { leagueId: string; moves: ReadonlyArray<{ playerId: string; toRosterId: string | null }> },
): Promise<Prisma.PrismaPromise<unknown>[]> {
  if (!holdsRights(league)) return []
  const teamOf = new Map(input.moves.flatMap((m) => (m.toRosterId ? [[m.playerId, m.toRosterId] as const] : [])))
  if (teamOf.size === 0) return []
  const rights = await db.devyRights.findMany({
    where: { leagueId: input.leagueId, devyPlayerId: { in: [...teamOf.keys()] }, state: { notIn: ENDED } },
    select: { id: true, devyPlayerId: true, rosterId: true },
  })
  const writes: Prisma.PrismaPromise<unknown>[] = []
  for (const [devyPlayerId, rosterId] of teamOf) {
    const live = rights.filter((r) => r.devyPlayerId === devyPlayerId)
    const right = live[0]
    if (!right || live.some((r) => r.rosterId === rosterId)) continue
    // One row per team and player: a right this team held before, long over, makes way for the live one.
    writes.push(db.devyRights.deleteMany({ where: { leagueId: input.leagueId, rosterId, devyPlayerId, state: { in: ENDED } } }))
    writes.push(db.devyRights.updateMany({ where: { id: right.id, rosterId: right.rosterId }, data: { rosterId } }))
  }
  return writes
}
