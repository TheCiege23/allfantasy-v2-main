/**
 * Draft pick roster-fit validation: position eligibility and roster size for IDP/standard leagues.
 * Ensures picked position is allowed by league template and roster does not exceed slot count.
 */

import { draftPoolRowMatchesEligiblePositions } from '@/lib/draft-room/draft-pool-eligible-positions'
import { loadDraftPositionRule } from '@/lib/live-draft-engine/draftPositionLimits'
import { getDraftEligiblePositionsFromPayload, getLeagueDraftTemplatePayload } from '@/lib/league/league-draft-template-payload'

export interface RosterFitValidationInput {
  leagueId: string
  rosterId: string
  existingPicks: { rosterId: string; position: string }[]
  newPickPosition: string
  /**
   * True for a pick no manager is choosing right now: one the clock makes, a keeper, a promoted devy player.
   * Those are never refused over a position limit (./draftPositionLimits.ts).
   */
  skipPositionLimits?: boolean
}

export interface RosterFitValidationResult {
  valid: boolean
  error?: string
}

/**
 * Validate that the new pick has an allowed position and the roster won't exceed template size.
 * Uses the same effective template as the draft pool and roster gate.
 */
export async function validateRosterFitForDraftPick(input: RosterFitValidationInput): Promise<RosterFitValidationResult> {
  const payload = await getLeagueDraftTemplatePayload(input.leagueId).catch(() => null)
  if (!payload) return { valid: true }

  const draftEligible = getDraftEligiblePositionsFromPayload(payload)
  const posUpper = (input.newPickPosition || '').trim().toUpperCase()
  if (!posUpper) return { valid: false, error: 'Position is required' }
  /*
   * 🛑 A SKIPPED PICK IS NOT A PLAYER. Forfeited picks (./forfeitedPickSkips.ts), the commissioner's
   * skip, expired-timer skips and slow-draft skips all submit position "SKIP" — which no template lists,
   * so every one of them was refused here as "not starter-eligible". A forfeited pick then fell through
   * to its original team, who made it: a tanking penalty with no effect (dynasty simulation, 2026-11-08).
   */
  if (posUpper === 'SKIP') return { valid: true }
  if (!draftPoolRowMatchesEligiblePositions(input.newPickPosition, draftEligible, payload.sport)) {
    return {
      valid: false,
      error: `Position "${input.newPickPosition}" is not starter-eligible in this league draft. Allowed: ${[...draftEligible].sort().join(', ')}.`,
    }
  }

  const totalSlots = payload.totalRosterSlots
  // A skipped pick takes no roster spot.
  const thisRosterPickCount = input.existingPicks.filter((p) => p.rosterId === input.rosterId && String(p.position ?? '').trim().toUpperCase() !== 'SKIP').length
  if (thisRosterPickCount + 1 > totalSlots) {
    return {
      valid: false,
      error: `Roster would exceed maximum size (${totalSlots} slots).`,
    }
  }
  if (!input.skipPositionLimits) {
    const rule = await loadDraftPositionRule(input.leagueId).catch(() => null)
    const held = input.existingPicks.filter((p) => p.rosterId === input.rosterId).map((p) => p.position)
    const refusal = rule?.refusal(held, input.newPickPosition)
    if (refusal) return { valid: false, error: refusal }
  }
  return { valid: true }
}

/**
 * Draft-targeting positions (starter-eligible, with empty-starter fallback) plus full roster union for callers that still need it.
 */
export async function getAllowedPositionsAndRosterSize(leagueId: string): Promise<{
  draftEligiblePositions: Set<string>
  sport: string
  rosterUnionAllowedPositions: Set<string>
  totalRosterSize: number
} | null> {
  const payload = await getLeagueDraftTemplatePayload(leagueId).catch(() => null)
  if (!payload) return null
  return {
    draftEligiblePositions: getDraftEligiblePositionsFromPayload(payload),
    sport: payload.sport,
    rosterUnionAllowedPositions: new Set(payload.allowedPositions),
    totalRosterSize: payload.totalRosterSlots,
  }
}

/**
 * Refuse a round count the league's rosters cannot hold.
 *
 * Every pick past a roster's slot count is rejected by `validateRosterFitForDraftPick`, and a draft
 * completes only on a FULL board (`rounds × teams`), so saving more rounds than roster slots made
 * the draft impossible to finish: the last rounds could never be picked. Returns an error message,
 * or `null` when the count fits (or the league has no roster template to judge it against).
 */
export async function validateDraftRoundsFitRoster(leagueId: string, rounds: number): Promise<string | null> {
  const payload = await getLeagueDraftTemplatePayload(leagueId).catch(() => null)
  const totalSlots = payload?.totalRosterSlots
  if (!totalSlots || !Number.isFinite(totalSlots) || totalSlots <= 0) return null
  if (rounds > totalSlots) {
    return `A ${rounds}-round draft cannot finish: rosters hold ${totalSlots} players. Use ${totalSlots} rounds or fewer, or add roster slots first.`
  }
  return null
}
