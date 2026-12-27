/**
 * Who holds which college players in a league, read from the rosters: what a yearly devy or college draft leaves off its
 * board, and what a pick checks before it gives a team the right to a player.
 *
 * The rosters decide, not the saved rights. Dropping a college player leaves his right with the team that dropped him, so
 * a right alone does not mean anyone still has him.
 */
import type { Prisma } from '@prisma/client'
import { collegePlayerIds } from '@/lib/c2c/campusLineup'
import { appendDevyLifecycleEvent } from '@/lib/devy/lifecycle/DevyAuditLog'
import { DEVY_LIFECYCLE_STATE } from '@/lib/devy/types'
import { getRosterPlayerIds } from '@/lib/waiver-wire/roster-utils'

const SECTIONS = ['starters', 'bench', 'ir', 'taxi', 'devy'] as const

type Held = {
  /** Everyone on a roster, by the id he is stored under. */
  ids: Set<string>
  /** College players only: a roster can hold one under his CollegeFootballData number, which could also be a pro's id. */
  collegeIds: Set<string>
}

/** One roster's players. Not `draftPicks`: a pick that was undone stays in that list. */
function heldOn(playerData: unknown): Held {
  const collegeIds = collegePlayerIds(playerData)
  const sections = playerData && typeof playerData === 'object' && !Array.isArray(playerData)
    ? (playerData as { lineup_sections?: Record<string, unknown> }).lineup_sections ?? {}
    : {}
  const rows = SECTIONS.flatMap((key) => (Array.isArray(sections[key]) ? (sections[key] as unknown[]) : []))
  const ids = rows.map((row) => (typeof row === 'string' ? row : String((row as { id?: unknown } | null)?.id ?? '')))
  return { ids: new Set([...getRosterPlayerIds(playerData).map(String), ...ids, ...collegeIds].filter(Boolean)), collegeIds }
}

const isHeld = (held: Held, player: { id: string; cfbdId: string | null }) =>
  held.ids.has(player.id) || (player.cfbdId != null && held.collegeIds.has(player.cfbdId))

/** The `devyPlayer` filter that leaves out everyone a team in the league holds. */
export async function notHeldInLeague(db: Pick<Prisma.TransactionClient, 'roster'>, leagueId: string): Promise<Prisma.DevyPlayerWhereInput> {
  const held = (await db.roster.findMany({ where: { leagueId }, select: { playerData: true } })).map((r) => heldOn(r.playerData))
  const ids = [...new Set(held.flatMap((h) => [...h.ids]))]
  const collegeIds = [...new Set(held.flatMap((h) => [...h.collegeIds]))]
  // `notIn` alone drops a player with no number on file: in SQL, nothing compared with a list is not "outside" it.
  return { AND: [{ id: { notIn: ids } }, { OR: [{ cfbdId: null }, { cfbdId: { notIn: collegeIds } }] }] }
}

/**
 * Before a team drafts a college player: refuse when a team still holds him, and clear the rights left behind by teams that
 * dropped him or whose pick of him was undone. Two open rights to one player stop the draft from being finished.
 *
 * A right already used to promote him stays: it is that team's history.
 */
export async function clearCollegeRightsNobodyHolds(tx: Prisma.TransactionClient, leagueId: string, playerId: string): Promise<void> {
  const player = await tx.devyPlayer.findUnique({ where: { id: playerId }, select: { id: true, cfbdId: true } })
  if (!player) return
  const rosters = await tx.roster.findMany({ where: { leagueId }, select: { playerData: true } })
  if (rosters.some((roster) => isHeld(heldOn(roster.playerData), player))) {
    throw Object.assign(new Error('College player already has rights in this league.'), { status: 409 })
  }
  const left = await tx.devyRights.findMany({
    where: { leagueId, devyPlayerId: playerId, state: { not: DEVY_LIFECYCLE_STATE.PROMOTED_TO_PRO } },
    select: { id: true, rosterId: true },
  })
  if (left.length === 0) return
  await tx.devyRights.deleteMany({ where: { id: { in: left.map((right) => right.id) } } })
  for (const right of left) {
    await appendDevyLifecycleEvent({ leagueId, eventType: 'rights_expired', rosterId: right.rosterId, devyPlayerId: playerId, payload: { rightsId: right.id, reason: 'no_longer_on_roster' } }, tx)
  }
}
