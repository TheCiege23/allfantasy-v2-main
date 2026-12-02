import 'server-only'

import { prisma } from '@/lib/prisma'
import { leagueHasPaidGuillotineRules } from './guillotinePaidAccess'
import { ADVANCED_KEY, isDefault, normalizeAdvanced, readAdvanced, type GuillotineAdvanced, type NormalizeError } from './chopSchedule'
import { calendarFitMessage, guillotineCalendarFit } from './calendarFit'
import { getGuillotineConfig } from './GuillotineLeagueConfig'
import { resolveGuillotineEndgame } from './endgameRules'
import { FAAB_RULES_CONFLICT_MESSAGE, movesChoppedFaab, readFaabOnChop } from './faabOnChop'
import { isPeriodEndWeek, periodEndWeek, readPeriodWeeks } from './eliminationPeriods'

/**
 * Save the guillotine chop schedule and immunity (rules in ./chopSchedule). AF Commissioner
 * (`commissioner_automation`) to change them — spec §4.5 lists them in the Commissioner column.
 * Resetting to the plain one-chop-a-week season is always allowed, so a lapsed plan never traps a
 * league on rules it can no longer edit. Written under the league row lock: League.settings is shared
 * by every settings writer.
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
  // A schedule that cannot reach a champion is refused here, with the reason (calendarFit.ts).
  const calendar = await loadCalendarForSchedule(leagueId, n.value).catch(() => null)
  if (calendar) {
    // Two-week periods (MLB): a chop can only land on a period's last week, so a special week anywhere
    // else would save and never happen.
    const deadWeek = Object.keys(n.value.overrides).map(Number).find((w) => !isPeriodEndWeek(w, calendar.startWeek, calendar.periodWeeks))
    if (deadWeek != null) {
      return { ok: false, error: 'bad_override', message: `This league chops every ${calendar.periodWeeks} weeks, so week ${deadWeek} cannot have its own chop count. Use the last week of a period (week ${periodEndWeek(deadWeek, calendar.startWeek, calendar.periodWeeks)}).` }
    }
    const fit = guillotineCalendarFit(calendar)
    if (!fit.fits) return { ok: false, error: 'calendar_too_short', message: calendarFitMessage(calendar, fit) }
  }
  if (!isDefault(n.value)) {
    // The league owner's plan, not the editor's (./guillotineRulesSave.ts `leagueHasPaidGuillotineRules`).
    if (!(await leagueHasPaidGuillotineRules(leagueId))) return { ok: false, error: 'not_entitled' }
  }
  const written = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM leagues WHERE id = ${leagueId} FOR UPDATE`
    const row = await tx.league.findUnique({ where: { id: leagueId }, select: { settings: true } })
    if (!row) return false
    // Under the lock, so a split saved a moment ago by the other editor is seen (faabOnChop.ts).
    if (n.value.faab.mode !== 'unchanged' && movesChoppedFaab(readFaabOnChop(row.settings))) return 'faab_conflict' as const
    const next = { ...((row.settings as Record<string, unknown> | null) ?? {}) }
    if (isDefault(n.value)) delete next[ADVANCED_KEY]
    else next[ADVANCED_KEY] = n.value
    await tx.league.update({ where: { id: leagueId }, data: { settings: next as object } })
    return true
  })
  if (written === 'faab_conflict') return { ok: false, error: 'faab_conflict', message: FAAB_RULES_CONFLICT_MESSAGE }
  return written ? { ok: true, value: n.value } : { ok: false, error: 'not_found' }
}

/** The league's calendar with a proposed chop schedule, or null when it cannot be read (then no check). */
async function loadCalendarForSchedule(leagueId: string, advanced: GuillotineAdvanced) {
  // allSettled, not all: with Promise.all one failed read rejects the batch and the OTHER failed reads
  // become unhandled rejections, even though the caller catches. A read that fails means no check.
  // Each read starts inside a promise, so a synchronous throw settles too instead of escaping mid-array.
  const settle = <T,>(read: () => Promise<T>) => Promise.resolve().then(read)
  const [configRead, leagueRead, countRead] = await Promise.allSettled([
    settle(() => getGuillotineConfig(leagueId)),
    settle(() => prisma.league.findUnique({ where: { id: leagueId }, select: { settings: true, guillotineEndgame: true } })),
    settle(() => prisma.roster.count({ where: { leagueId } })),
  ])
  if (configRead.status !== 'fulfilled' || leagueRead.status !== 'fulfilled' || countRead.status !== 'fulfilled') return null
  const config = configRead.value
  const league = leagueRead.value
  const teamCount = countRead.value
  if (!config || !league || !(teamCount > 0) || config.eliminationEndWeek == null) return null
  const endgame = resolveGuillotineEndgame(league)
  return {
    teamCount,
    startWeek: config.eliminationStartWeek,
    endWeek: config.eliminationEndWeek,
    baseChops: config.teamsPerChop,
    advanced,
    threshold: endgame.threshold,
    finalPeriods: endgame.cumulativePeriods,
    periodWeeks: readPeriodWeeks(league.settings),
  }
}
