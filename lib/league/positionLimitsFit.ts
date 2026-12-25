/**
 * Can a team still be built inside these position limits? Asked before a limit is saved and before a roster change
 * that a limit could make impossible: a league that starts two quarterbacks and allows one could never fill its
 * lineup, and limits adding up to fewer players than a team has spots would leave its draft unable to finish.
 */
import { MAX_POSITION_LIMIT, hasPositionLimits, leaguePositionLimits, positionLimitGroup, positionLimitGroups, type PositionLimits } from '@/lib/league/positionLimits'
import { allowedPositionsForSlot, normalizeToken } from '@/lib/redraft/lineupValidation'
import { resolveRedraftRosterConfig } from '@/lib/redraft/rosterConfigResolver'
import { startingSlotFill } from '@/lib/waiver-wire/startingSlotFill'

export type PositionLimitsProblem =
  /** Starting spots nobody would be left to fill. */
  | { code: 'starters'; slots: string[] }
  /** Every position is limited and together they allow fewer players than a team's starters and bench. */
  | { code: 'total'; allowed: number; spots: number }

/** Lineup spots this rule can judge: position groups that can fill each, with the tokens the lineup uses for them. */
function readSlots(sport: string, settings: unknown) {
  const config = resolveRedraftRosterConfig(sport, settings ?? null)
  const capacities = new Map<string, number>()
  const tokens = new Map<string, Set<string>>()
  for (const [slot, count] of config.starterCapacities) {
    const known = allowedPositionsForSlot(sport, slot).flatMap((token) => {
      const group = positionLimitGroup(sport, token)
      return group ? [[group, normalizeToken(token)] as const] : []
    })
    if (known.length === 0) continue
    capacities.set(slot, count)
    for (const [group, token] of known) tokens.set(group, (tokens.get(group) ?? new Set()).add(token))
  }
  return { capacities, tokens, benchSlots: config.benchSlots }
}

export type PositionLimitChoice = {
  position: string
  /** Starting spots only this position can fill: a limit below it could never work. */
  starters: number
}

/** The positions this league's lineup uses, in the sport's order, and how many spots a team has for them all. */
export function positionLimitChoices(sport: string, settings: unknown): { choices: PositionLimitChoice[]; spots: number } {
  const { capacities, tokens, benchSlots } = readSlots(sport, settings)
  const only = new Map<string, number>()
  for (const [slot, count] of capacities) {
    const groups = new Set(allowedPositionsForSlot(sport, slot).map((token) => positionLimitGroup(sport, token)))
    if (groups.size !== 1) continue
    const [group] = groups
    if (group) only.set(group, (only.get(group) ?? 0) + count)
  }
  return {
    choices: positionLimitGroups(sport)
      .filter((group) => tokens.has(group))
      .map((position) => ({ position, starters: only.get(position) ?? 0 })),
    spots: [...capacities.values()].reduce((sum, count) => sum + count, 0) + benchSlots,
  }
}

/**
 * The numbers worth offering: from the starters only this position can fill, up to every spot a team has. A deep roster
 * (MLB dynasty has 41) stops at the highest limit that can be saved.
 */
export function positionLimitOptions(choice: PositionLimitChoice, spots: number, current?: number): number[] {
  const lowest = Math.max(1, choice.starters)
  const options = Array.from({ length: Math.max(0, Math.min(spots, MAX_POSITION_LIMIT) - lowest + 1) }, (_, i) => lowest + i)
  return current != null && !options.includes(current) ? [current, ...options] : options
}

/**
 * Which of a league's drafts a limit reaches (lib/live-draft-engine/draftPositionLimits.ts): never a rookie or
 * college one, and no draft at all once college rounds are part of the startup.
 */
export type PositionLimitDrafts = 'all' | 'startup' | 'none'

export function positionLimitDrafts(leagueType: string | null | undefined, conceptSetup?: unknown): PositionLimitDrafts {
  const type = String(leagueType ?? '').trim().toLowerCase()
  if (type === 'devy' || type === 'c2c') return 'none'
  if (type !== 'dynasty') return 'all'
  return (conceptSetup as { devyRoundsEnabled?: unknown } | null | undefined)?.devyRoundsEnabled === true ? 'none' : 'startup'
}

/** Football's flex spots as the roster names them; the lineup's own tokens are shorter. */
const FLEX_NAMES: Readonly<Record<string, string>> = { FLX: 'FLEX', SF: 'SUPERFLEX' }

export function positionLimitsProblem(sport: string, settings: unknown, limits: PositionLimits): PositionLimitsProblem | null {
  const { capacities, tokens, benchSlots } = readSlots(sport, settings)
  const starters = [...capacities.values()].reduce((sum, count) => sum + count, 0)
  if (starters === 0) return null
  // The fullest team the limits allow: up to the limit at each position, and enough for every spot where there is none.
  const players = [...tokens].flatMap(([group, positions]) =>
    Array.from({ length: Math.min(limits[group] ?? starters, starters) }, (_, i) => ({ id: `${group}-${i}`, positions: [...positions] })),
  )
  const fill = startingSlotFill({ sport, starterCapacities: capacities, players })
  if (fill.filled < fill.slots) return { code: 'starters', slots: [...new Set(fill.unfilledSlots)].map((slot) => FLEX_NAMES[slot] ?? slot) }

  const spots = starters + benchSlots
  const groups = [...tokens.keys()]
  if (groups.every((group) => limits[group] != null)) {
    const allowed = groups.reduce((sum, group) => sum + limits[group]!, 0)
    if (allowed < spots) return { code: 'total', allowed, spots }
  }
  return null
}

/** For limits that name a position this sport does not have, or a number that is not one. */
export function positionLimitsInvalidMessage(): string {
  return `Position limits must be whole numbers from 1 to ${MAX_POSITION_LIMIT} for this sport's positions.`
}

export function positionLimitsProblemMessage(problem: PositionLimitsProblem): string {
  return problem.code === 'starters'
    ? `With these position limits a team could not fill every starting spot (${problem.slots.join(', ')}). Raise the limit for a position that starts there.`
    : `These position limits allow ${problem.allowed} players in all, but a team has ${problem.spots} spots. Raise one, or leave a position with no limit.`
}

/** Why a league may not switch to this roster while its position limits stand, or null. */
export function rosterChangeRefusedByLimits(
  league: { sport: unknown; platform: string | null; settings: unknown },
  slots: Record<string, number>,
): string | null {
  const limits = leaguePositionLimits(league)
  if (!hasPositionLimits(limits)) return null
  const problem = positionLimitsProblem(String(league.sport ?? 'NFL'), { roster: { config: { sections: [{ slots }] } } }, limits)
  if (!problem) return null
  return problem.code === 'starters'
    ? `This roster does not fit your position limits: a team could not fill every starting spot (${problem.slots.join(', ')}). Change the limits first.`
    : `This roster does not fit your position limits: they allow ${problem.allowed} players in all and it has ${problem.spots} spots. Change the limits first.`
}
