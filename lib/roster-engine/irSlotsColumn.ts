/**
 * The IR / IL count a roster layout gives, and keeping `League.irSlots` on it (2026-11-15).
 *
 * Lineups are checked against the saved slot map (lib/redraft/rosterConfigResolver.ts), which carries IR / IL as a
 * slot. `League.irSlots` is a separate column read by trade context, league summaries and the AI. The settings
 * window used to change only the column and the roster editor only the map, so the two drifted. The roster editor
 * now writes both.
 */
import { prisma } from '@/lib/prisma'
import { isInjuredReserveRosterSlot } from '@/lib/redraft/rosterConfigResolver'

/** Total IR / IL / reserve seats in a slot map (taxi and devy are not injured reserve). */
export function injuredReserveSlotCount(slots: Record<string, unknown>): number {
  let total = 0
  for (const [key, raw] of Object.entries(slots ?? {})) {
    const n = Math.floor(Number(raw))
    if (Number.isFinite(n) && n > 0 && isInjuredReserveRosterSlot(key)) total += n
  }
  return total
}

/** Never throws: the roster save it follows has already succeeded. */
export async function syncLeagueIrSlotsColumn(leagueId: string, slots: Record<string, unknown>): Promise<void> {
  const irSlots = injuredReserveSlotCount(slots)
  try {
    await prisma.league.update({ where: { id: leagueId }, data: { irSlots } })
  } catch {
    // The column is a summary; lineups read the slot map, which is already saved.
  }
}

/**
 * The slot map with its IR / IL seats set to `irSlots`, or null when it already has that many.
 *
 * 🛑 THE SETTINGS HUB'S "INJURY RESERVE SPOTS" CHANGED NOTHING A LINEUP CHECK SEES (2026-11-29). The hub saved only
 * `League.irSlots`; lineups count IR seats from the saved slot map, so raising IR from 1 to 3 in Settings still
 * refused a second player on IR (`ir_slot_overflow`). The column follows the map when the roster editor saves
 * (above); this is the other direction. The seats keep the map's own name for them (NBA / MLB say IL), and a map with
 * none takes `fallbackKey`, the sport template's. Pure.
 */
export function slotsWithIrCount(
  slots: Record<string, number>,
  irSlots: number,
  fallbackKey = 'IR',
): Record<string, number> | null {
  const target = Math.max(0, Math.floor(irSlots))
  if (injuredReserveSlotCount(slots) === target) return null
  const irKeys = Object.keys(slots).filter((k) => isInjuredReserveRosterSlot(k))
  const key = irKeys[0] ?? fallbackKey
  const next: Record<string, number> = {}
  for (const [k, n] of Object.entries(slots)) if (!irKeys.includes(k)) next[k] = n
  next[key] = target
  return next
}

/**
 * Write `irSlots` into a native league's saved roster layout through the roster editor's own writer, so its
 * validation and copy-sync apply. Returns an error message when the layout refuses the count; null otherwise.
 */
export async function applyIrSlotsToRosterLayout(
  leagueId: string,
  irSlots: number,
  actorUserId: string,
): Promise<string | null> {
  const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { sport: true, leagueType: true } })
  if (!league) return null
  const [{ getRosterEngineRegistry }, { writeLeagueRosterConfig }] = await Promise.all([
    import('@/lib/roster-engine/RosterEngineRegistry'),
    import('@/lib/roster-engine/UnifiedRosterConfigService'),
  ])
  const service = getRosterEngineRegistry().getService(league.sport as never)
  const config = await service.getConfig(leagueId)
  const templateSlots = (service.resolveDefaultTemplate(league.leagueType ?? 'redraft') as { slots?: Record<string, number> }).slots ?? {}
  const fallbackKey = Object.keys(templateSlots).find((k) => isInjuredReserveRosterSlot(k)) ?? 'IR'
  const next = slotsWithIrCount(config.slots as Record<string, number>, irSlots, fallbackKey)
  if (!next) return null
  try {
    await writeLeagueRosterConfig(leagueId, { templateKey: 'custom', slots: next }, { userId: actorUserId, auditAction: 'updated' })
    return null
  } catch (error) {
    return error instanceof Error ? error.message : 'Could not change the IR spots'
  }
}
