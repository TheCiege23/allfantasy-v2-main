import 'server-only'

import { prisma } from '@/lib/prisma'
import { leagueHasPaidGuillotineRules } from './guillotinePaidAccess'
import { ADVANCED_KEY, isDefault, normalizeAdvanced, readAdvanced, type GuillotineAdvanced, type NormalizeError } from './chopSchedule'
import { calendarFitMessage, guillotineCalendarFit, isStandardChopSchedule, standardChopSchedule } from './calendarFit'
import { FAAB_RULES_CONFLICT_MESSAGE, movesChoppedFaab, readFaabOnChop } from './faabOnChop'
import { isPeriodEndWeek, periodEndWeek } from './eliminationPeriods'
import { resolveGuillySeasonScope } from './guillySeasonScope'
import { loadLeagueCalendar } from './leagueCalendar'

/**
 * Save the guillotine chop schedule and immunity (rules in ./chopSchedule). AF Commissioner
 * (`commissioner_automation`) to change them — spec §4.5 lists them in the Commissioner column.
 * Resetting to the standard season is always allowed, so a lapsed plan never traps a league on rules it can no
 * longer edit. Written under the league row lock: League.settings is shared by every settings writer.
 *
 * 2026-12-16: STANDARD is one chop a week, or the opening double chops creation plans when one a week cannot finish
 * (./calendarFit.ts `standardChopSchedule`). A free 20-team NFL league was refused its own reset, because the plain
 * schedule it asked for does not reach a champion; the reset now saves the plan creation would have made.
 */

export type SaveAdvancedError = NormalizeError | 'not_entitled' | 'not_found' | 'calendar_too_short' | 'faab_conflict'

export async function readGuillotineAdvanced(leagueId: string): Promise<GuillotineAdvanced> {
  const row = await prisma.league.findUnique({ where: { id: leagueId }, select: { settings: true } })
  return readAdvanced(row?.settings)
}

export async function saveGuillotineAdvanced(
  leagueId: string,
  userId: string,
  raw: unknown,
): Promise<{ ok: true; value: GuillotineAdvanced } | { ok: false; error: SaveAdvancedError; message?: string }> {
  const n = normalizeAdvanced(raw)
  if (!n.ok) return n
  let value = n.value
  let standard = isDefault(value)
  // A schedule that cannot reach a champion is refused here, with the reason (calendarFit.ts).
  const [loaded, scope] = await Promise.all([loadLeagueCalendar(leagueId).catch(() => null), resolveGuillySeasonScope(leagueId)])
  if (loaded) {
    const calendar = { ...loaded.calendar, advanced: value }
    // Two-week periods (MLB): a chop can only land on a period's last week, so a special week anywhere
    // else would save and never happen.
    const deadWeek = Object.keys(value.overrides).map(Number).find((w) => !isPeriodEndWeek(w, calendar.startWeek, calendar.periodWeeks))
    if (deadWeek != null) {
      return { ok: false, error: 'bad_override', message: `This league chops every ${calendar.periodWeeks} weeks, so week ${deadWeek} cannot have its own chop count. Use the last week of a period (week ${periodEndWeek(deadWeek, calendar.startWeek, calendar.periodWeeks)}).` }
    }
    // Wipeout (./wipeout.ts) eliminates nobody, so no schedule is too short for it.
    if (!loaded.wipeout) {
      let fit = guillotineCalendarFit(calendar)
      const planned = !fit.fits && standard ? standardChopSchedule(calendar) : null
      if (planned) {
        value = planned
        calendar.advanced = planned
        fit = guillotineCalendarFit(calendar)
      }
      if (!fit.fits) return { ok: false, error: 'calendar_too_short', message: calendarFitMessage(calendar, fit) }
      standard = standard || isStandardChopSchedule(calendar)
    }
  }
  if (!standard) {
    // The league owner's plan, not the editor's (./guillotineRulesSave.ts `leagueHasPaidGuillotineRules`).
    if (!(await leagueHasPaidGuillotineRules(leagueId))) return { ok: false, error: 'not_entitled' }
  }
  const written = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM leagues WHERE id = ${leagueId} FOR UPDATE`
    const row = await tx.league.findUnique({ where: { id: leagueId }, select: { settings: true } })
    if (!row) return false
    value = keepDecidedWeeks(value, readAdvanced(row.settings), scope?.currentScoringPeriod ?? 0)
    // Under the lock, so a split saved a moment ago by the other editor is seen (faabOnChop.ts).
    if (value.faab.mode !== 'unchanged' && movesChoppedFaab(readFaabOnChop(row.settings))) return 'faab_conflict' as const
    const next = { ...((row.settings as Record<string, unknown> | null) ?? {}) }
    if (isDefault(value)) delete next[ADVANCED_KEY]
    else next[ADVANCED_KEY] = value
    await tx.league.update({ where: { id: leagueId }, data: { settings: next as object } })
    return true
  })
  if (written === 'faab_conflict') return { ok: false, error: 'faab_conflict', message: FAAB_RULES_CONFLICT_MESSAGE }
  return written ? { ok: true, value } : { ok: false, error: 'not_found' }
}

/**
 * A week the chop engine has already decided keeps the special-week count it was decided with. Changing it afterwards
 * chops nobody and un-chops nobody, but it would move the bye day of the week being played, which follows a chop and
 * not a "no chop" week (./byeDay.ts), and with it that week's scores. Pure.
 */
export function keepDecidedWeeks(next: GuillotineAdvanced, saved: GuillotineAdvanced, decidedThrough: number): GuillotineAdvanced {
  const overrides = { ...next.overrides }
  for (const week of new Set([...Object.keys(next.overrides), ...Object.keys(saved.overrides)].map(Number))) {
    if (week > decidedThrough) continue
    if (week in saved.overrides) overrides[week] = saved.overrides[week]!
    else delete overrides[week]
  }
  return { ...next, overrides }
}
