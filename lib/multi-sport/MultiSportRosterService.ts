/**
 * Multi-sport roster service: resolve roster template and validate slot/position by sport.
 * Delegates to RosterTemplateService and SportRegistry for positions.
 */
import type { LeagueSport } from '@prisma/client'
import { isCollegeOnlySlot } from '@/lib/draft/draftSettingsPolicy'
import { leagueSportToSportType } from './SportConfigResolver'
import { getRosterTemplate, getOrCreateLeagueRosterConfig, type RosterTemplateDto } from './RosterTemplateService'
import { getPositionsForSport } from './SportRegistry'

/**
 * The template a PRO lineup is shown, filled and saved against: a C2C league's college lineup spots become devy seats,
 * which is where its college players sit (lib/c2c/campusLineup.ts has the campus lineup itself).
 *
 * 🛑 READ AS STARTING SPOTS, THEY ASKED FOR PROS IN THE CAMPUS LINEUP (2026-12-25). The lineup screen drew `C2C_QB` and the
 * rest as pro spots, the auto-fill planned pro bench players for them, and the save check had seats for none of a football
 * team's 19 college players and 8 of a basketball team's 24, so it refused every lineup either one saved.
 */
function withCollegeSeatsAsDevy(template: RosterTemplateDto): RosterTemplateDto {
  const misplaced = (slot: RosterTemplateDto['slots'][number]) =>
    slot.starterCount + slot.benchCount > 0 && isCollegeOnlySlot(slot.slotName, template.sportType)
  if (!template.slots.some(misplaced)) return template
  return {
    ...template,
    slots: template.slots.map((slot) =>
      misplaced(slot)
        ? { ...slot, starterCount: 0, benchCount: 0, devyCount: slot.devyCount + slot.starterCount + slot.benchCount }
        : slot,
    ),
  }
}

/**
 * Get roster template for a league's sport (and optional format).
 * When leagueId is provided and league is IDP, uses commissioner IDP config for roster slots.
 *
 * For lineups. A draft fills both sides of a C2C roster and reads `getLeagueDraftTemplatePayload` instead.
 */
export async function getRosterTemplateForLeague(
  leagueSport: LeagueSport,
  formatType?: string,
  leagueId?: string
): Promise<RosterTemplateDto> {
  const sportType = leagueSportToSportType(leagueSport)
  const format = formatType ?? 'standard'
  return withCollegeSeatsAsDevy(await getRosterTemplate(sportType, format, leagueId))
}

/**
 * Get or create league roster config; returns template id and overrides.
 */
export async function resolveLeagueRosterConfig(
  leagueId: string,
  leagueSport: LeagueSport,
  formatType?: string
): Promise<{ templateId: string; overrides: Record<string, unknown> | null }> {
  const sportType = leagueSportToSportType(leagueSport)
  const format = formatType ?? 'standard'
  return getOrCreateLeagueRosterConfig(leagueId, sportType, format)
}

/**
 * Check if a position is valid for the given sport (and optional format, e.g. IDP for NFL).
 */
export function isPositionAllowedForSport(
  sport: LeagueSport,
  position: string,
  formatType?: string
): boolean {
  const sportType = leagueSportToSportType(sport)
  const positions = getPositionsForSport(sportType, formatType)
  return positions.includes(position)
}

/**
 * Resolve allowed positions for a slot (from template slot or sport-wide).
 */
export function getAllowedPositionsForSlot(
  slotAllowedPositions: string[],
  sport: LeagueSport
): string[] {
  if (slotAllowedPositions.length > 0) return slotAllowedPositions
  return getPositionsForSport(leagueSportToSportType(sport))
}
