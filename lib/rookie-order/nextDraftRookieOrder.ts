/**
 * THE ORDER A NEW ROOKIE DRAFT IS SEATED IN, WHEN LAST SEASON'S STANDINGS SEAT IT.
 *
 * 🛑 THE CREATED DRAFT AND THE SETTINGS PREVIEW USED TWO DIFFERENT RULES (dynasty walkthrough, 2026-12-01).
 * The preview (`lib/league/rookieDraftOrder.ts`) and the live order use the engine
 * (`rookieOrderEngine.ts`): every non-playoff team first, then the playoff field by seed, and true
 * Max PF for "Reverse Max PF". `createNextLeagueDraft` sorted the standings itself, held back only the
 * champion and the runner-up, and ranked "Max PF" on points scored. So a semifinal loser could pick
 * ahead of a team that missed the playoffs, a team could still tank its way up by benching its best
 * players, and the draft that opened did not match the order the league had been shown.
 *
 * Now the created draft takes the engine's order whenever the engine has the season the draft is
 * seated from. Anything else (an imported league, a team the engine cannot place) returns null and
 * the caller keeps its own standings order.
 *
 * ⚠ Max PF is true Max PF where the league can compute it (weekly lineups). A daily-lineup league
 * (most NBA, NHL and MLB) has none yet, so the engine ranks those teams on points for, as the
 * preview already says it does.
 */
import { computeRookieOrder, type RookieOrderConfig } from './rookieOrderEngine'
import type { LoadedRookieOrderInput } from './loadRookieOrderInput'
import type { AutomaticRookieOrderMethod } from './automaticRookieOrder'

/** The automatic methods as engine settings. The playoff field is always ordered by original seed with finalists last. */
export function engineConfigForMethod(method: AutomaticRookieOrderMethod): RookieOrderConfig {
  return {
    // A season-total best ball league ranks on points scored (automaticRookieOrder.ts).
    nonPlayoff: method === 'max_pf' ? 'reverse_max_pf' : method === 'reverse_points' ? 'reverse_points_for' : 'reverse_record',
    playoff: 'reverse_seed',
    withinRound: 'worse_seed',
  }
}

/**
 * The engine's order as last season's team ids (`RedraftRoster.id`), first pick first — or null when the
 * engine's season is not the one given (`seasonTeamIds`), the regular season is not over, or the engine
 * did not seat every team exactly once.
 */
export async function engineRookieOrderForNextDraft(args: {
  leagueId: string
  method: AutomaticRookieOrderMethod
  /** The outgoing season's team ids; the engine must have read exactly these. */
  seasonTeamIds: readonly string[]
  load?: (leagueId: string) => Promise<LoadedRookieOrderInput | null>
}): Promise<string[] | null> {
  const load = args.load ?? (async (id: string) => (await import('./loadRookieOrderInput')).loadRookieOrderInput(id))
  const loaded = await load(args.leagueId)
  if (!loaded || !loaded.input.regularSeasonComplete) return null

  const want = new Set(args.seasonTeamIds)
  const engineTeams = loaded.input.teams.map((t) => t.teamId)
  if (want.size === 0 || engineTeams.length !== want.size || engineTeams.some((id) => !want.has(id))) return null

  const result = computeRookieOrder({ ...loaded.input, config: engineConfigForMethod(args.method) })
  const order = result.slots.map((s) => s.teamId)
  if (order.length !== want.size || new Set(order).size !== order.length || order.some((id) => !want.has(id))) return null
  return order
}
