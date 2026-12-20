/**
 * 🛑 AN UNDONE CHOP WITH NO REPLACEMENT QUIETLY LEFT THE SEASON ONE TEAM TOO MANY. The undo (./chopUndoService.ts)
 * restores the team and leaves the week closed, which is what the commissioner asked for: re-running that week's chop
 * would only chop the same team again. But the schedule was built to reach the last team (or the Final N) with a
 * chop in that week, and nothing said the season now runs out of weeks first — the league found out on the last
 * week, with two teams alive and no chop left.
 *
 * So the undo card says it before the commissioner confirms, and the undo's answer says it again: how many teams
 * would be left after the last chop week, and that a double-chop week fixes it. Nothing is changed for them; the
 * chop schedule stays the commissioner's.
 *
 * The walk is the save's own (./calendarFit.ts), started at the week after the undone one with the teams alive now.
 */
import { prisma } from '@/lib/prisma'
import { guillotineCalendarFit } from './calendarFit'
import { readAdvanced, type GuillotineAdvanced } from './chopSchedule'
import { DEFAULT_END_WEEK_BY_SPORT, getGuillotineConfig } from './GuillotineLeagueConfig'
import { resolveGuillotineEndgame } from './endgameRules'
import { readPeriodWeeks } from './eliminationPeriods'
import { readRedemption } from './redemption'
import { readGuillotineMode } from './wipeout'
import { normalizeToSupportedSport } from '@/lib/sport-scope'

export type UndoSeasonFitInput = {
  /** Teams alive once the undone team(s) are back. */
  aliveAfterUndo: number
  /** The week whose chop is undone (a period's last week). */
  undoneWeek: number
  endWeek: number
  baseChops: number
  advanced: GuillotineAdvanced
  /** Teams left when eliminations stop: 1, or N for a Final N. */
  threshold: number
  finalPeriods: number
  periodWeeks: number
  /** Teams still due back through Redemption after the undone week (0 = none). */
  stillReturning: number
}

export type UndoSeasonFit = { fits: true } | { fits: false; survivorsAtEnd: number; endWeek: number; target: number }

/** Pure. Whether the rest of the chop schedule still reaches the end of the season with nobody chopped in `undoneWeek`. */
export function seasonFitAfterUndo(input: UndoSeasonFitInput): UndoSeasonFit {
  const teamCount = Math.max(0, Math.floor(input.aliveAfterUndo)) + Math.max(0, Math.floor(input.stillReturning))
  if (teamCount <= input.threshold) return { fits: true }
  const fit = guillotineCalendarFit({
    teamCount,
    startWeek: input.undoneWeek + 1,
    endWeek: input.endWeek,
    baseChops: input.baseChops,
    advanced: input.advanced,
    threshold: input.threshold,
    finalPeriods: input.finalPeriods,
    periodWeeks: input.periodWeeks,
    returning: null,
  })
  if (fit.fits) return { fits: true }
  return { fits: false, survivorsAtEnd: fit.survivorsAtEnd, endWeek: input.endWeek, target: input.threshold }
}

/** One sentence for the commissioner. Null when the season still fits. */
export function undoSeasonFitWarning(fit: UndoSeasonFit, undoneWeek: number, language: 'en' | 'es' = 'en'): string | null {
  if (fit.fits) return null
  if (fit.survivorsAtEnd > fit.target) {
    return language === 'es'
      ? `Si nadie queda eliminado en la semana ${undoneWeek}, la temporada termina con ${fit.survivorsAtEnd} equipos vivos tras la semana ${fit.endWeek}. Elige otro equipo para eliminar, o añade una semana de doble eliminación en las reglas.`
      : `With nobody chopped in week ${undoneWeek}, the season ends with ${fit.survivorsAtEnd} teams still alive after week ${fit.endWeek}. Chop a different team instead, or add a double-chop week under Chop rules.`
  }
  return language === 'es'
    ? `Si nadie queda eliminado en la semana ${undoneWeek}, la final ya no cabe antes de la semana ${fit.endWeek}. Elige otro equipo para eliminar, o añade una semana de doble eliminación en las reglas.`
    : `With nobody chopped in week ${undoneWeek}, the final no longer fits before week ${fit.endWeek}. Chop a different team instead, or add a double-chop week under Chop rules.`
}

/**
 * Reads the league's schedule and answers for an undo of `undoneWeek` that leaves `aliveAfterUndo` teams alive.
 * Never throws; anything unreadable answers "fits" (a warning that cannot be worked out must not block an undo).
 */
export async function loadSeasonFitAfterUndo(leagueId: string, undoneWeek: number, aliveAfterUndo: number): Promise<UndoSeasonFit> {
  try {
    const [config, league] = await Promise.all([
      getGuillotineConfig(leagueId),
      prisma.league.findUnique({ where: { id: leagueId }, select: { sport: true, settings: true, guillotineEndgame: true } }),
    ])
    if (!config || !league) return { fits: true }
    const settings = (league.settings as Record<string, unknown> | null) ?? {}
    // A Wipeout league eliminates nobody: there is no field to shrink.
    if (readGuillotineMode(settings) === 'wipeout') return { fits: true }
    const sport = normalizeToSupportedSport(league.sport)
    const endWeek = config.eliminationEndWeek ?? DEFAULT_END_WEEK_BY_SPORT[sport as keyof typeof DEFAULT_END_WEEK_BY_SPORT] ?? 18
    const endgame = resolveGuillotineEndgame(league)
    const redemption = readRedemption(settings)
    const stillReturning = redemption?.enabled && redemption.week != null && redemption.week > undoneWeek ? Math.max(0, redemption.returningTeams) : 0
    const advanced = readAdvanced(league.settings)
    return seasonFitAfterUndo({
      aliveAfterUndo,
      undoneWeek,
      endWeek,
      baseChops: config.teamsPerChop,
      advanced,
      threshold: endgame.threshold,
      finalPeriods: endgame.cumulativePeriods,
      periodWeeks: readPeriodWeeks(settings),
      stillReturning,
    })
  } catch (error) {
    console.warn('[guillotine] undo: the season fit could not be checked', JSON.stringify({ leagueId, undoneWeek, error: error instanceof Error ? error.message : String(error) }))
    return { fits: true }
  }
}
