/**
 * The AUTO-LINEUP after a re-entry draft (owner, 2026-12-03). Every re-entry pick lands on the bench
 * (lib/dispersal-draft/nativeDispersal.ts `settleNativeClaimAtPick`), so a returning team that is not best ball would
 * start its comeback week with nobody in its lineup. When the re-entry draft completes, each returning team's
 * starting slots are filled from its new roster, in PICK ORDER — the team's earliest picks are its best players by
 * the board — with the same slot matching the season draft uses (`matchStarterSlots`), so a multi-position player
 * moves to a flex spot when a later pick needs his position. The manager can change it any time before lock.
 *
 * Only unlocked rows are moved; a starter already locked by his game keeps his slot and that slot is not refilled.
 * IR and taxi rows are never touched. Never throws: a failed lineup costs the auto-fill, never the draft.
 */
import { matchStarterSlots } from '@/lib/redraft/nativeDraftRosterTemplate'
import { resolveRedraftRosterConfig } from '@/lib/redraft/rosterConfigResolver'
import { allowedPositionsForSlot, normalizeToken } from '@/lib/redraft/lineupValidation'

const KEEP = new Set(['IR', 'TAXI', 'DEVY'])
const BENCH = 'BENCH'

export type LineupRow = { id: string; position: string; slotType: string; isLocked: boolean; addedAt: Date }

/**
 * Pure: the slot each row should hold (only rows whose slot changes are returned).
 * `starterCapacities`: the league's starting slots and their counts (rosterConfigResolver).
 */
export function planReentryLineup(sport: string, starterCapacities: ReadonlyMap<string, number>, rows: readonly LineupRow[]): Map<string, string> {
  const isStarter = (slot: string) => starterCapacities.has(normalizeToken(slot))
  // A locked starter keeps his seat: one fewer of that slot to fill.
  const remaining = new Map(starterCapacities)
  for (const r of rows) {
    if (r.isLocked && isStarter(r.slotType)) remaining.set(normalizeToken(r.slotType), Math.max(0, (remaining.get(normalizeToken(r.slotType)) ?? 0) - 1))
  }
  const slots = [...remaining].flatMap(([slotName, count]) =>
    Array.from({ length: count }, () => ({ slotName, allowedPositions: allowedPositionsForSlot(sport, slotName) })))
  const movable = rows
    .filter((r) => !r.isLocked && !KEEP.has(normalizeToken(r.slotType)))
    .sort((a, b) => a.addedAt.getTime() - b.addedAt.getTime() || a.id.localeCompare(b.id))
  const seat = matchStarterSlots(movable.map((r) => r.position), slots)
  const out = new Map<string, string>()
  movable.forEach((r, i) => {
    const next = seat[i] == null ? BENCH : slots[seat[i]!]!.slotName
    if (next !== r.slotType) out.set(r.id, next)
  })
  return out
}

/** Fill each returning team's lineup once its re-entry draft is complete. Returns how many rows moved. */
export async function setReentryLineups(leagueId: string, rosterIds: readonly string[]): Promise<number> {
  try {
    const { prisma } = await import('@/lib/prisma')
    const { seasonTeamsByRoster } = await import('@/lib/dispersal-draft/nativeDispersal')
    const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { sport: true, settings: true } })
    if (!league) return 0
    const sport = String(league.sport ?? 'NFL')
    const { starterCapacities } = resolveRedraftRosterConfig(sport, league.settings)
    const teams = await seasonTeamsByRoster(prisma as never, leagueId)
    let moved = 0
    for (const rosterId of rosterIds) {
      const team = teams.get(rosterId)
      if (!team) continue
      const rows = await prisma.redraftRosterPlayer.findMany({
        where: { rosterId: team, droppedAt: null },
        select: { id: true, position: true, slotType: true, isLocked: true, addedAt: true },
      })
      const plan = planReentryLineup(sport, starterCapacities, rows)
      for (const [id, slotType] of plan) {
        const before = rows.find((r) => r.id === id)?.slotType
        // Guarded on the slot read and the lock, so a manager's own move since is never overwritten.
        const res = await prisma.redraftRosterPlayer.updateMany({ where: { id, droppedAt: null, isLocked: false, slotType: before }, data: { slotType } })
        moved += res.count
      }
    }
    return moved
  } catch (error) {
    console.warn('[guillotine] re-entry auto-lineup skipped; the draft stands', {
      leagueId,
      error: error instanceof Error ? error.message : String(error),
    })
    return 0
  }
}

/** The draft is done: fill the lineups, and tell the league the returning teams are set. Never throws. */
export async function onReentryDraftComplete(leagueId: string, rosterIds: readonly string[]): Promise<void> {
  const moved = await setReentryLineups(leagueId, rosterIds)
  try {
    const { prisma } = await import('@/lib/prisma')
    const { resolveRosterDisplayNames } = await import('./rosterDisplayNames')
    const { createLeagueChatMessage } = await import('@/lib/league-chat/LeagueChatMessageService')
    const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { userId: true } })
    if (!league?.userId) return
    const names = await resolveRosterDisplayNames(leagueId, [...rosterIds])
    const list = rosterIds.map((id) => names.get(id) ?? 'a team').join(' and ')
    const one = rosterIds.length === 1
    await createLeagueChatMessage(
      leagueId,
      league.userId,
      `✅ The re-entry draft is done. ${list} ${one ? 'has its' : 'have their'} new roster${moved > 0 ? ', with a starting lineup set from the best picks — managers can change it before lock' : ''}.`,
      {
        idempotencyKey: `guillotine-reentry-done:${leagueId}:${[...rosterIds].sort().join(',')}`,
        type: 'host_announcement',
        metadata: { senderIsHost: true, guillotineReentryDone: true },
      },
    )
  } catch (error) {
    console.warn('[guillotine] re-entry completion announcement failed', { leagueId, error: error instanceof Error ? error.message : String(error) })
  }
}
