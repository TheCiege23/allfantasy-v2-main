import { prospectIdsOf } from '@/lib/core-app/dynastyRosterMarkers'
import { getNormalizedLineupSections } from '@/lib/roster/LineupTemplateValidation'
import type { RosterSlot } from './rosterGroups'

/**
 * Which spot each player on a stored roster holds: starter, bench, injured reserve, taxi or college.
 *
 * Every platform stores the flat lists (`starters`, `reserve`, `taxi`); some rosters carry `lineup_sections`
 * too, and in production on 2026-12-23 the two agreed on all 15,849 rosters that had both. The flat list is
 * read first and the section only where the flat list is missing or empty.
 *
 * ⚠ NO STARTERS ON FILE IS `null`, NOT "BENCH". Outside the season an imported league stores an empty lineup,
 * and calling the whole team "Bench" would say something about it that nobody recorded.
 */

function flatIds(playerData: unknown, ...keys: string[]): string[] {
  const data = playerData && typeof playerData === 'object' && !Array.isArray(playerData) ? (playerData as Record<string, unknown>) : {}
  return keys.flatMap((key) => {
    const list = data[key]
    if (!Array.isArray(list)) return []
    return list.map((entry) => {
      if (entry && typeof entry === 'object') {
        const rec = entry as Record<string, unknown>
        return String(rec.id ?? rec.player_id ?? '')
      }
      return entry == null ? '' : String(entry)
    }).filter((id) => id !== '' && id !== '0')
  })
}

export function rosterSlotReader(
  playerData: unknown,
): (playerId: string, isCollege?: boolean) => RosterSlot | null {
  const sections = getNormalizedLineupSections(playerData)
  const either = (flat: string[], section: Array<Record<string, unknown>>) =>
    new Set(flat.length ? flat : section.map((row) => String(row.id ?? '')).filter((id) => id !== '' && id !== '0'))
  const starters = either(flatIds(playerData, 'starters'), sections.starters)
  const ir = either(flatIds(playerData, 'reserve', 'ir'), sections.ir)
  const taxi = either(flatIds(playerData, 'taxi'), sections.taxi)
  const college = prospectIdsOf(playerData)
  return (id, isCollege = false) => {
    if (isCollege || college.has(id)) return 'college'
    if (starters.has(id)) return 'starter'
    if (ir.has(id)) return 'ir'
    if (taxi.has(id)) return 'taxi'
    return starters.size > 0 ? 'bench' : null
  }
}
