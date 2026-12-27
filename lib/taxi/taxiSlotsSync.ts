/**
 * One taxi squad size (2026-11-15; every store and every long-term format, 2026-12-27).
 *
 * The size that is ENFORCED is the TAXI count in the league's saved roster layout: a lineup save is checked against it.
 * Four other places hold a copy:
 *   - `League.taxiSlots`: whether the league has a taxi squad at all, the spots the Team page shows, where drafted
 *     rookies go, and what a new season keeps;
 *   - `DynastyLeagueConfig.taxiSlots`: the dynasty settings and the rules card;
 *   - `DevyLeagueConfig.taxiSize` and `C2CLeagueConfig.taxiSize`: the Devy and C2C settings, and trade advice.
 *
 * 🛑 EACH SCREEN SAVED ONLY SOME OF THEM. The settings pages never changed the layout, so raising the size from 4 to 6
 * still refused a fifth player. Devy and C2C leagues were worse off: `League.taxiSlots` stayed 0 from the day they were
 * created, so no lineup save could put anyone on a taxi squad, whatever their settings said.
 *
 * A settings page now writes the layout first (`applyTaxiSizeToRosterLayout`, which can refuse), then the copies
 * (`syncTaxiSize`). The roster editor saves the layout itself and calls `syncTaxiSize`.
 */
import { prisma } from '@/lib/prisma'
import { isNativePlatform } from '@/lib/dashboard/platform-label'
import { leagueSupportsTaxiDevy } from '@/lib/league-creation/prospectStashPolicy'

function count(n: unknown): number | null {
  const v = Math.floor(Number(n))
  return Number.isFinite(v) && v >= 0 ? v : null
}

/** The taxi spots in a saved roster layout. */
export function taxiSeatCount(slots: Record<string, unknown> | null | undefined): number {
  return count(slots?.TAXI) ?? 0
}

/** The layout with its taxi spots set to `taxiSlots`, or null when it already has that many. */
export function slotsWithTaxiCount(slots: Record<string, number>, taxiSlots: number): Record<string, number> | null {
  return taxiSeatCount(slots) === taxiSlots ? null : { ...slots, TAXI: taxiSlots }
}

/**
 * Save the size in the league's roster layout, through the roster editor's own writer. Returns why it was refused (a
 * sport allows only so many), or null. A league whose format has no taxi squad, or whose roster shape is its
 * provider's, is left alone.
 */
export async function applyTaxiSizeToRosterLayout(leagueId: string, taxiSlots: unknown, actorUserId: string): Promise<string | null> {
  const size = count(taxiSlots)
  if (size == null) return 'Enter a taxi size of 0 or more.'
  const league = await prisma.league.findUnique({
    where: { id: leagueId },
    select: { sport: true, platform: true, leagueType: true, leagueVariant: true, isDynasty: true },
  })
  if (!league || !isNativePlatform(league.platform) || !leagueSupportsTaxiDevy(league)) return null
  const [{ getRosterEngineRegistry }, { writeLeagueRosterConfig }] = await Promise.all([
    import('@/lib/roster-engine/RosterEngineRegistry'),
    import('@/lib/roster-engine/UnifiedRosterConfigService'),
  ])
  const registry = getRosterEngineRegistry()
  if (!registry.isSupported(String(league.sport))) return null
  const config = await registry.getService(league.sport as never).getConfig(leagueId)
  const next = slotsWithTaxiCount((config.slots ?? {}) as Record<string, number>, size)
  if (!next) return null
  try {
    await writeLeagueRosterConfig(leagueId, { templateKey: 'custom', slots: next }, { userId: actorUserId, auditAction: 'updated' })
    return null
  } catch (error) {
    return error instanceof Error ? error.message : 'Could not change the taxi size.'
  }
}

/** Write the size to every copy, after the layout has it. Never throws: the save it follows has already succeeded. */
export async function syncTaxiSize(leagueId: string, taxiSlots: unknown): Promise<void> {
  const size = count(taxiSlots)
  if (size == null) return
  const where = { leagueId }
  const writes = [
    () => prisma.league.update({ where: { id: leagueId }, data: { taxiSlots: size } }),
    () => prisma.dynastyLeagueConfig.updateMany({ where, data: { taxiSlots: size } }),
    () => prisma.devyLeagueConfig.updateMany({ where, data: { taxiSize: size } }),
    () => prisma.c2CLeagueConfig.updateMany({ where, data: { taxiSize: size } }),
  ]
  for (const write of writes) {
    try {
      await write()
    } catch (e) {
      console.warn('[taxi-slots] sync failed', { leagueId, error: e instanceof Error ? e.message : String(e) })
    }
  }
}
