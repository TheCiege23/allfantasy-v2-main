/**
 * Assign draft picks to lineup sections using a sport-aware roster template.
 *
 * Called from `finalizeRosterAssignments()` on draft completion so that every
 * roster has a structured `lineup_sections` (and legacy `starters` array) that
 * the weekly scoring engine can read. Without this step, `playerData.starters`
 * is undefined and `extractStarterIds()` in `lib/scoring/scoring-engine.ts`
 * returns an empty list — scoring all rosters at 0 points.
 *
 * Algorithm: greedy pass in draft order. For each pick, place in the first
 * empty starter slot whose `allowedPositions` covers the pick's (normalized)
 * position. Remaining picks go to bench. We do NOT populate IR / taxi / devy
 * here — those are roster-management lists filled after the draft.
 */

import { isCollegeOnlySlot } from '@/lib/draft/draftSettingsPolicy'
import { matchesStarterPositions } from '@/lib/roster/LineupTemplateValidation'
import type { RosterTemplateDto, RosterTemplateSlotDto } from '@/lib/multi-sport/RosterTemplateService'

export interface DraftPickForLineup {
  playerId: string | null
  playerName: string
  position: string
  team?: string | null
  /** Drafted in a startup TAXI round (lib/taxi/startupTaxiRounds.ts): goes to the taxi squad, never a starter or bench spot. */
  taxi?: boolean
}

type StarterSlotInstance = {
  slot: RosterTemplateSlotDto
  filled: DraftPickForLineup | null
}

interface LineupSectionsFromPicks {
  starters: Array<Record<string, unknown>>
  bench: Array<Record<string, unknown>>
  ir: Array<Record<string, unknown>>
  taxi: Array<Record<string, unknown>>
  devy: Array<Record<string, unknown>>
}

/**
 * The template's PRO starting spots, one entry per seat.
 *
 * 🛑 A C2C TEMPLATE ALSO LISTS THE COLLEGE LINEUP (`C2C_QB`, `C2C_G`, …), AND ONLY PROS ARE SEATED HERE: college picks go
 * to the devy section, and a team's campus starters are marked there (lib/c2c/campusLineup.ts). Reading every spot started
 * 18 pros in a 9-spot football lineup (measured 2026-12-25), and the season scorer counts every starter.
 */
function expandStarterSlots(template: RosterTemplateDto): StarterSlotInstance[] {
  const sorted = template.slots
    .filter((slot) => !isCollegeOnlySlot(slot.slotName, template.sportType))
    .sort((a, b) => (a.slotOrder ?? 0) - (b.slotOrder ?? 0))
  const instances: StarterSlotInstance[] = []
  for (const slot of sorted) {
    const count = Math.max(0, slot.starterCount ?? 0)
    for (let i = 0; i < count; i += 1) {
      instances.push({ slot, filled: null })
    }
  }
  // Flex / multi-position slots get placed LAST so exact-match slots are filled
  // first and flex capacity is preserved for spillover picks.
  instances.sort((a, b) => {
    const aFlex = a.slot.isFlexibleSlot || (a.slot.allowedPositions?.length ?? 0) > 1
    const bFlex = b.slot.isFlexibleSlot || (b.slot.allowedPositions?.length ?? 0) > 1
    if (aFlex === bFlex) return 0
    return aFlex ? 1 : -1
  })
  return instances
}

function slotAcceptsPosition(slot: RosterTemplateSlotDto, position: string): boolean {
  if (!position.trim()) return false
  const allowed = slot.allowedPositions ?? []
  return allowed.length === 0 || matchesStarterPositions(allowed, position)
}

function toLineupRecord(pick: DraftPickForLineup): Record<string, unknown> {
  const id = (pick.playerId ?? '').trim()
  return {
    id,
    name: pick.playerName,
    position: String(pick.position || 'UTIL').toUpperCase(),
    team: pick.team ?? null,
  }
}

/**
 * Main entry point. `picks` MUST be in draft order (lowest overall first).
 * Picks with no `playerId` (rare, e.g. custom write-in) are skipped because
 * scoring needs a stable id.
 */
export function buildLineupSectionsFromPicks(
  picks: DraftPickForLineup[],
  template: RosterTemplateDto,
): LineupSectionsFromPicks {
  const placed = new Set<number>()
  const starterInstances = expandStarterSlots(template)
  const withIds = picks.filter((p) => (p.playerId ?? '').trim().length > 0)
  // Taxi-round picks are taxi players from the moment the draft ends: they take no starter or bench spot.
  const taxiPicks = withIds.filter((p) => p.taxi === true)
  const validPicks = withIds.filter((p) => p.taxi !== true)

  for (let i = 0; i < validPicks.length; i += 1) {
    const pick = validPicks[i]!
    const idx = starterInstances.findIndex(
      (inst) => inst.filled === null && slotAcceptsPosition(inst.slot, pick.position),
    )
    if (idx >= 0) {
      starterInstances[idx]!.filled = pick
      placed.add(i)
    }
  }

  const starters = starterInstances
    .filter((inst): inst is StarterSlotInstance & { filled: DraftPickForLineup } => inst.filled !== null)
    .map((inst) => toLineupRecord(inst.filled))

  const bench = validPicks
    .map((pick, i) => (placed.has(i) ? null : pick))
    .filter((p): p is DraftPickForLineup => p !== null)
    .map(toLineupRecord)

  return {
    starters,
    bench,
    ir: [],
    taxi: taxiPicks.map(toLineupRecord),
    devy: [],
  }
}
