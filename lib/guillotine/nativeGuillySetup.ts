/**
 * What a Guilly league needs before AllFantasy can chop it, for a league that was not created here.
 *
 * 🛑 A SWITCHED GUILLY LEAGUE NEVER CHOPPED ANYBODY, AND NOTHING SAID SO (2026-12-24). Creation writes a
 * `GuillotineLeagueConfig` row beside the league; the in-place switch wrote none, and an import carries its type in
 * `leagueType` alone. `getGuillotineConfig` answered null for that pair, so the weekly run filed the league as
 * `not_guillotine`: no chop, no stall alert (only a Guilly league can be stuck), and no head-to-head schedule either.
 * Nobody had switched one yet: 0 of the 61 imported Guilly leagues on production had the row.
 *
 * Three things, the same ones creation decides:
 *   the row        `guillotineConfigDefaults`, which creation now uses too, so the two cannot drift
 *   the columns    `guillotineMode` on; `bestBallMode` OFF (guillotineBestBall.ts: that column makes a league a Best
 *                  Ball league everywhere, and the import copies it from the host); no playoff columns
 *   the settings   best ball lineups kept in `settings.best_ball`, where a Guilly league keeps them; a chop schedule
 *                  that reaches a champion for this many teams; the bye day, for a sport that has one
 *
 * A setting the commissioner already saved in AllFantasy wins over every default here.
 */
import type { Prisma } from '@prisma/client'
import { clearPlayoffFieldForGuillotine } from '@/lib/league-import/guillotineNoPlayoffs'
import { BYE_DAY_KEY, byeDaySettingFor, supportsByeDay } from './byeDay'
import { guillotineCalendarFit, planGuillotineChopSchedule } from './calendarFit'
import { ADVANCED_KEY, readAdvanced } from './chopSchedule'
import { readPeriodWeeks } from './eliminationPeriods'
import { resolveGuillotineEndgame } from './endgameRules'
import { GUILLOTINE_BEST_BALL_KEY, readGuillotineBestBall } from './guillotineBestBall'
import { isGuillotineFormat } from './nativeGuillotineScreens'
import { getGuillotineSportConfig } from './sportConfig'
import { readGuillotineMode } from './wipeout'

/** The chop settings every Guilly league starts with, in the shape of its `GuillotineLeagueConfig` row. */
export function guillotineConfigDefaults(sport: string) {
  const profile = getGuillotineSportConfig(sport)
  return {
    eliminationStartWeek: 1,
    eliminationEndWeek: profile?.regularSeasonWeeks ?? null,
    teamsPerChop: 1,
    correctionWindow: 'after_stat_corrections',
    statCorrectionHours: profile?.correctionWindowHours ?? 48,
    tiebreakerOrder: ['bench_points', 'season_points', 'previous_period', 'draft_slot', 'commissioner', 'random'],
    dangerMarginPoints: 10,
    rosterReleaseTiming: 'next_waiver_run',
    commissionerOverride: true,
  }
}

type SwitchedLeague = {
  sport: string
  leagueType?: string | null
  leagueVariant?: string | null
  guillotineMode?: boolean | null
  bestBallMode?: boolean | null
  guillotineEndgame?: string | null
  settings: unknown
}

/** The league columns the setup changes, read before it so undo can put them back. */
export const GUILLY_SETUP_COLUMNS = {
  guillotineMode: true, bestBallMode: true, guillotineEndgame: true, guillotineEndgameThreshold: true,
  playoffWeeksPerRound: true, playoffSeedingRule: true, playoffLowerBracket: true,
} as const satisfies Prisma.LeagueSelect

export type NativeGuillySetup = {
  config: ReturnType<typeof guillotineConfigDefaults>
  /** Replaces `League.settings`. */
  settings: Record<string, unknown>
  columns: {
    guillotineMode: true
    bestBallMode: false
    guillotineEndgame: string
    guillotineEndgameThreshold: number
    playoffTeams: 0
    playoffStartWeek: null
    playoffWeeksPerRound: null
    playoffSeedingRule: null
    playoffLowerBracket: null
  }
}

/** The setup for a league moving onto AllFantasy, or null when it is not a Guilly league. */
export function planNativeGuillySetup(league: SwitchedLeague, teamCount: number): NativeGuillySetup | null {
  if (!isGuillotineFormat(league)) return null
  const before = league.settings && typeof league.settings === 'object' && !Array.isArray(league.settings)
    ? (league.settings as Record<string, unknown>)
    : {}
  // The clear reads the format from the settings, and an import can say it in the column alone.
  const cleared = clearPlayoffFieldForGuillotine({ ...before, leagueTypeConfirmation: undefined, conceptRules: { concept: 'guillotine' } })
  const settings: Record<string, unknown> = { ...cleared }
  for (const key of ['leagueTypeConfirmation', 'conceptRules']) {
    if (key in before) settings[key] = before[key]
    else delete settings[key]
  }

  const endgame = resolveGuillotineEndgame(league)
  settings.guillotineEndgame = endgame.format
  // The host's best ball switch can be in either place; a Guilly league reads the setting.
  if (league.bestBallMode === true || readGuillotineBestBall(before)) settings[GUILLOTINE_BEST_BALL_KEY] = true
  if (supportsByeDay(league.sport) && settings[BYE_DAY_KEY] === undefined) settings[BYE_DAY_KEY] = byeDaySettingFor(true, 1)

  const config = guillotineConfigDefaults(league.sport)
  if (config.eliminationEndWeek != null && settings[ADVANCED_KEY] === undefined && readGuillotineMode(settings) !== 'wipeout') {
    const calendar = {
      teamCount,
      startWeek: config.eliminationStartWeek,
      endWeek: config.eliminationEndWeek,
      baseChops: config.teamsPerChop,
      threshold: endgame.threshold,
      finalPeriods: endgame.cumulativePeriods,
      periodWeeks: readPeriodWeeks(settings),
    }
    // As creation: opening double chops only when one a week cannot reach a champion. A field too large for any
    // schedule is not refused here; the season then ends ranked by survival, and the commissioner can resize first.
    const planned = guillotineCalendarFit({ ...calendar, advanced: readAdvanced(settings) }).fits ? null : planGuillotineChopSchedule(calendar)
    if (planned) settings[ADVANCED_KEY] = planned
  }

  return {
    config,
    settings,
    columns: {
      guillotineMode: true, bestBallMode: false,
      guillotineEndgame: endgame.format, guillotineEndgameThreshold: endgame.threshold,
      playoffTeams: 0, playoffStartWeek: null, playoffWeeksPerRound: null, playoffSeedingRule: null, playoffLowerBracket: null,
    },
  }
}

/** Write the chop settings row unless the league already has one. True when this call created it. */
export async function ensureGuillyConfigRow(
  tx: Prisma.TransactionClient,
  leagueId: string,
  config: NativeGuillySetup['config'],
): Promise<boolean> {
  const existing = await tx.guillotineLeagueConfig.findUnique({ where: { leagueId }, select: { id: true } })
  if (existing) return false
  await tx.guillotineLeagueConfig.create({
    data: { leagueId, ...config, tiebreakerOrder: config.tiebreakerOrder as unknown as Prisma.InputJsonValue },
  })
  return true
}
