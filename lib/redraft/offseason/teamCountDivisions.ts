/**
 * Divisions when a dynasty league's team count changes in the offseason (./dynastyExpansion.ts,
 * ./dynastyContraction.ts — owner, 2026-12-02: "support leagues with divisions").
 *
 * The division rule (lib/league/divisions/leagueDivisions.ts `validateDivisionSetup`): every division within one
 * team of the others, at least two teams each.
 *   - ADDING teams: each new team joins the division with the fewest teams (the lowest-numbered on a tie). Adding to
 *     the smallest never makes a balanced league unbalanced, so no question has to be asked.
 *   - REMOVING teams: they leave their divisions. If that leaves the divisions more than one apart, the
 *     commissioner moves teams between divisions in the same step (`moves`), and the removal is refused with the
 *     sizes it needs until they balance. A league left with too few teams for its number of divisions is refused:
 *     the commissioner lowers the number of divisions first.
 * A league with divisions off is returned untouched (null).
 */
import { DIVISION_CONFIG_KEY, evenDivisionSizes, readDivisionConfig, validateDivisionSetup } from '@/lib/league/divisions/leagueDivisions'

export type DivisionChange =
  | { ok: true; settings: Record<string, unknown> | null }
  | { ok: false; error: string }

/**
 * The league settings with division assignments updated for the team count change, or `settings: null` when the
 * league has no divisions. `teamIds` are the `LeagueTeam.id`s in the league AFTER the change. Pure.
 */
export function divisionsAfterTeamCountChange(input: {
  settings: unknown
  teamIds: readonly string[]
  added?: readonly string[]
  removed?: readonly string[]
  /** Commissioner's moves for a removal: `LeagueTeam.id` → division index. */
  moves?: Readonly<Record<string, number>>
}): DivisionChange {
  const config = readDivisionConfig(input.settings)
  if (config.count < 2 || Object.keys(config.teamAssignments).length === 0) return { ok: true, settings: null }

  const removed = new Set(input.removed ?? [])
  const assignments: Record<string, number> = {}
  for (const [teamId, idx] of Object.entries(config.teamAssignments)) if (!removed.has(teamId)) assignments[teamId] = idx
  for (const [teamId, idx] of Object.entries(input.moves ?? {})) {
    if (!input.teamIds.includes(teamId)) return { ok: false, error: 'A team you moved is not in this league.' }
    if (!Number.isInteger(idx) || idx < 0 || idx >= config.count) return { ok: false, error: 'A team was moved to a division that does not exist.' }
    assignments[teamId] = idx
  }
  for (const teamId of input.added ?? []) {
    const sizes = new Array<number>(config.count).fill(0)
    for (const idx of Object.values(assignments)) sizes[idx] += 1
    assignments[teamId] = sizes.indexOf(Math.min(...sizes))
  }

  const check = validateDivisionSetup(
    { count: config.count, names: config.names.map((n, i) => n.trim() || `Division ${i + 1}`), teamAssignments: assignments },
    input.teamIds,
  )
  if (!check.ok) {
    if (check.code === 'TOO_FEW_TEAMS') {
      return { ok: false, error: `${config.count} divisions need at least ${config.count * 2} teams. Lower the number of divisions first, then change the team count.` }
    }
    if (check.code === 'UNEVEN') {
      return {
        ok: false,
        error: `Removing these teams leaves the divisions uneven. Move teams so they are ${evenDivisionSizes(input.teamIds.length, config.count).join(' + ')}, then remove them.`,
      }
    }
    return { ok: false, error: check.error }
  }
  const base = input.settings && typeof input.settings === 'object' && !Array.isArray(input.settings) ? { ...(input.settings as Record<string, unknown>) } : {}
  const raw = base[DIVISION_CONFIG_KEY] && typeof base[DIVISION_CONFIG_KEY] === 'object' ? { ...(base[DIVISION_CONFIG_KEY] as Record<string, unknown>) } : {}
  base[DIVISION_CONFIG_KEY] = { ...raw, teamAssignments: assignments }
  return { ok: true, settings: base }
}
