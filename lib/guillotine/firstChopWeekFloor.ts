/**
 * The FIRST CHOP WEEK the commissioner configured, kept while the draft floor holds it higher (2026-12-15).
 *
 * A league that drafts late cannot chop a week it had not drafted for, so before the first chop the weekly driver
 * (./nativeGuillotineWeek.ts) raises the first chop week to the week after the draft (./draftWeekFloor.ts) and SAVES
 * it as `GuillotineLeagueConfig.eliminationStartWeek`, so the engine, the settings page and the rules page all say
 * the same. That row belongs to the league, not to a season, and nothing ever lowered it again: a league set to
 * start chopping in week 1 that drafted in week 6 started its NEXT season in week 7 as well.
 *
 * So the raise now remembers what it replaced, in `League.settings` (no new column):
 *
 *   settings.guillotineFirstChopFloor = { week, raisedTo, redraftSeasonId, season }
 *
 *   week             the first chop week the commissioner had configured
 *   raisedTo         what the draft floor saved over it
 *   redraftSeasonId  the season it was raised for, and `season` that season's year
 *
 * Once the league has a LATER season, the configured week is the one in effect again:
 *
 *   - every reader gets it at once, because `getGuillotineConfig` (./GuillotineLeagueConfig.ts) answers with
 *     `firstChopWeekInEffect`. So the pages are right from the day the league is renewed, and the week a
 *     commissioner sees before the draft is the week the season will start from;
 *   - the weekly driver then writes it back to the row and drops the note, before that season's first chop and
 *     before its own draft floor is applied.
 *
 * 2026-12-16: A LARGE LEAGUE'S OPENING DOUBLE CHOPS MOVE WITH THE FLOOR. Creation plans them for weeks 1, 2, ... by
 * number, so a league that drafted in week 3 started in week 4 with its extra chops already behind it, and could not
 * reach a champion. The raise moves that opening run (./calendarFit.ts `scheduleForFirstChopWeek`) and remembers it in
 * the same note (`opening`), and the next season puts it back.
 *
 * ⚠ ONLY WHILE THE ROW STILL HOLDS `raisedTo`. A first chop week saved since is a decision; it stands, and saving
 * one drops the note (`forgetFirstChopFloorOnSave`, called by `upsertGuillotineConfig`).
 *
 * ⚠ THE SEASON THE FLOOR WAS RAISED FOR IS NEVER TOUCHED: the note only counts for a later season, so the floor
 * holds for the rest of its own season, after the first chop as before it.
 */
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { guillotineCalendarFit, planGuillotineChopSchedule, scheduleForFirstChopWeek, type CalendarFitInput } from './calendarFit'
import { ADVANCED_KEY, normalizeAdvanced, readAdvanced, type GuillotineAdvanced } from './chopSchedule'

type ChopSteps = GuillotineAdvanced['steps']

export const FIRST_CHOP_FLOOR_KEY = 'guillotineFirstChopFloor'

export type FirstChopFloor = {
  /** The first chop week the commissioner configured. */
  week: number
  /** The week the draft floor saved in its place. */
  raisedTo: number
  /** The `RedraftSeason` the floor was raised for. */
  redraftSeasonId: string
  /** That season's year. */
  season: number | null
  /** The opening chops the raise moved: as they were, and as saved. Absent when none moved. */
  opening?: { from: ChopSteps; to: ChopSteps }
}

/** A season, as the note is compared with it: its `RedraftSeason` id and year. */
export type FloorSeason = { id: string; season: number | null }

const asRecord = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? { ...(v as Record<string, unknown>) } : {})
const week = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v >= 1 ? v : null)

const steps = (v: unknown): ChopSteps | null => {
  const n = normalizeAdvanced({ steps: v })
  return Array.isArray(v) && n.ok ? n.value.steps : null
}

/** The stored note; null when absent or malformed (a malformed note is never acted on). Pure. */
export function readFirstChopFloor(settings: unknown): FirstChopFloor | null {
  const raw = settings && typeof settings === 'object' && !Array.isArray(settings) ? (settings as Record<string, unknown>)[FIRST_CHOP_FLOOR_KEY] : null
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>
  const configured = week(r.week)
  const raisedTo = week(r.raisedTo)
  if (configured == null || raisedTo == null || raisedTo <= configured) return null
  if (typeof r.redraftSeasonId !== 'string' || !r.redraftSeasonId) return null
  const moved = asRecord(r.opening)
  const from = steps(moved.from)
  const to = steps(moved.to)
  return {
    week: configured,
    raisedTo,
    redraftSeasonId: r.redraftSeasonId,
    season: typeof r.season === 'number' && Number.isInteger(r.season) ? r.season : null,
    ...(from && to ? { opening: { from, to } } : {}),
  }
}

/**
 * Was the floor raised for a season BEFORE `season`? Another season row is not enough: it has to be a later year,
 * so a season row re-made within one year keeps its floor. Pure.
 */
export function floorIsFromEarlierSeason(note: FirstChopFloor, season: FloorSeason): boolean {
  if (note.redraftSeasonId === season.id) return false
  return note.season == null || season.season == null || season.season > note.season
}

/** What a raise remembers: the week it replaces, or the configured week an earlier raise already replaced. Pure. */
export function nextFirstChopFloor(
  settings: unknown,
  input: { redraftSeasonId: string; season: number | null; from: number; to: number },
): FirstChopFloor {
  const prior = readFirstChopFloor(settings)
  // The floor moved again (a later draft finished): the configured week is still the first one it replaced.
  const again = prior != null && prior.raisedTo === input.from
  return {
    week: again ? prior.week : input.from,
    raisedTo: input.to,
    redraftSeasonId: input.redraftSeasonId,
    season: input.season,
    ...(again && prior.opening ? { opening: prior.opening } : {}),
  }
}

/**
 * The first chop week in effect: the saved one, or the configured one once last season's draft floor no longer
 * applies. Costs nothing for a league with no note; otherwise one read of the league's newest season. Never throws:
 * when the season cannot be read the saved week stands, as before.
 */
export async function firstChopWeekInEffect(leagueId: string, savedWeek: number, settings: unknown): Promise<number> {
  const note = readFirstChopFloor(settings)
  if (!note || note.raisedTo !== savedWeek) return savedWeek
  try {
    const newest = await prisma.redraftSeason.findFirst({
      where: { leagueId },
      orderBy: [{ season: 'desc' }, { createdAt: 'desc' }],
      select: { id: true, season: true },
    })
    return newest && floorIsFromEarlierSeason(note, { id: newest.id, season: newest.season }) ? note.week : savedWeek
  } catch {
    return savedWeek
  }
}

/**
 * Raise the saved first chop week to the draft floor and remember what it replaced, together: one transaction under
 * the league row lock (League.settings is shared by every settings writer). The row is only ever raised, as before
 * (`eliminationStartWeek < to`); a league with no config row saves nothing and so remembers nothing.
 */
export async function raiseFirstChopWeekToDraftFloor(input: {
  leagueId: string
  redraftSeasonId: string
  season: number | null
  /** The first chop week in hand: the one being replaced. */
  from: number
  /** The week after the draft. */
  to: number
  /** The rest of the season's calendar, so the opening chops can move with it. Absent (Wipeout, unknown) = they stay. */
  calendar?: Omit<CalendarFitInput, 'advanced' | 'startWeek'> | null
}): Promise<void> {
  /** Teams still alive after the last chop week when even a re-planned schedule cannot finish. Null = it fits. */
  let short: { survivors: number; endWeek: number; target: number } | null = null
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM leagues WHERE id = ${input.leagueId} FOR UPDATE`
    const raised = await tx.guillotineLeagueConfig.updateMany({
      where: { leagueId: input.leagueId, eliminationStartWeek: { lt: input.to } },
      data: { eliminationStartWeek: input.to },
    })
    if (!((raised?.count ?? 0) > 0)) return
    const row = await tx.league.findUnique({ where: { id: input.leagueId }, select: { settings: true } })
    const settings = asRecord(row?.settings)
    const note = nextFirstChopFloor(settings, input)
    if (input.calendar) {
      const saved = readAdvanced(settings)
      let moved = scheduleForFirstChopWeek({ ...input.calendar, startWeek: input.to, advanced: saved }, input.from)
      /*
       * 🛑 A LEAGUE WITH NO OPENING RUN TO MOVE WAS LEFT SHORT, SILENTLY. Seats are sized on the week the draft STARTS
       * (./lateStartSeats.ts) and the first chop is the week after it FINISHES; a draft with a long pick clock can end
       * weeks later, and a schedule that fit with one chop a week then runs out of season with teams still standing.
       * A schedule nobody has touched (no steps, no exact weeks, no teams-left rules) is re-planned the way creation
       * plans it: the fewest opening double chops that finish. A schedule the commissioner wrote is theirs and is left
       * alone; when the season still cannot finish, they are told once (below).
       */
      const calendar = { ...input.calendar, startWeek: input.to }
      if (!guillotineCalendarFit({ ...calendar, advanced: moved }).fits) {
        const untouched = moved.steps.length === 0 && Object.keys(moved.overrides ?? {}).length === 0 && !moved.remaining?.length
        const planned = untouched ? planGuillotineChopSchedule(calendar) : null
        if (planned && planned.steps.length > 0) moved = { ...moved, steps: planned.steps }
        const fit = guillotineCalendarFit({ ...calendar, advanced: moved })
        if (!fit.fits) short = { survivors: fit.survivorsAtEnd, endWeek: calendar.endWeek, target: calendar.threshold }
      }
      if (moved !== saved) {
        settings[ADVANCED_KEY] = moved
        note.opening = { from: note.opening?.from ?? saved.steps, to: moved.steps }
      }
    }
    settings[FIRST_CHOP_FLOOR_KEY] = note
    await tx.league.update({ where: { id: input.leagueId }, data: { settings: settings as Prisma.InputJsonValue } })
  })
  if (short) await warnSeasonShortAfterDraft(input.leagueId, input.to, short)
}

/** Told once per league and first chop week. Best effort: the raise has already been saved. */
async function warnSeasonShortAfterDraft(leagueId: string, firstChopWeek: number, short: { survivors: number; endWeek: number; target: number }): Promise<void> {
  try {
    console.warn('[guillotine] the season cannot finish from its first chop week', JSON.stringify({ leagueId, firstChopWeek, ...short }))
    const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { name: true, userId: true } })
    const { commissionerUserIds } = await import('./commissionerTiebreakStore')
    const userIds = await commissionerUserIds(leagueId, league?.userId ?? null)
    if (!userIds.length) return
    const { dispatchNotification } = await import('@/lib/notifications/NotificationDispatcher')
    const leagueName = league?.name?.trim() || 'Your Guilly league'
    const ending = short.survivors > short.target
      ? `the season would end with ${short.survivors} teams still standing after week ${short.endWeek}`
      : `the final no longer fits before week ${short.endWeek}`
    await dispatchNotification({
      userIds,
      category: 'commissioner_alerts',
      type: 'guillotine_season_short_after_draft',
      title: `${leagueName} needs more chops to finish`,
      body: `The draft ended later than planned, so the first chop is week ${firstChopWeek} and ${ending}. Add double-chop weeks under Chop rules, or move the last chop week later.`,
      actionHref: `/league/${leagueId}`,
      actionLabel: 'Open league',
      leagueId,
      meta: { firstChopWeek, ...short },
      severity: 'high',
      dedupePrefix: `guillotine-season-short:${leagueId}:w${firstChopWeek}`,
    })
  } catch (error) {
    console.warn('[guillotine] the short-season warning could not be sent', JSON.stringify({ leagueId, error: error instanceof Error ? error.message : String(error) }))
  }
}

/**
 * A later season: write the configured first chop week back to the row and drop the note, once. Returns the week
 * now saved when it changed, or null when nothing was restored. `settings` is the caller's copy, used only to leave
 * without a query when there is nothing to do; the check is repeated under the lock.
 *
 * Only for a season with no chop yet. The caller decides that: the driver calls it in its "before the first chop"
 * step.
 */
export async function restoreConfiguredFirstChopWeek(input: {
  leagueId: string
  redraftSeasonId: string
  season: number | null
  settings?: unknown
}): Promise<number | null> {
  const season: FloorSeason = { id: input.redraftSeasonId, season: input.season }
  if (input.settings !== undefined) {
    const note = readFirstChopFloor(input.settings)
    if (!note || !floorIsFromEarlierSeason(note, season)) return null
  }
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM leagues WHERE id = ${input.leagueId} FOR UPDATE`
    const row = await tx.league.findUnique({ where: { id: input.leagueId }, select: { settings: true } })
    const note = readFirstChopFloor(row?.settings)
    if (!note || !floorIsFromEarlierSeason(note, season)) return null
    // Matched on the value the floor saved, so a week saved since is never overwritten.
    const restored = await tx.guillotineLeagueConfig.updateMany({
      where: { leagueId: input.leagueId, eliminationStartWeek: note.raisedTo },
      data: { eliminationStartWeek: note.week },
    })
    const settings = asRecord(row?.settings)
    delete settings[FIRST_CHOP_FLOOR_KEY]
    const saved = readAdvanced(settings)
    // Only while the schedule is still the one the raise saved; a schedule changed since is a decision, and stands.
    if (note.opening && (restored?.count ?? 0) > 0 && JSON.stringify(saved.steps) === JSON.stringify(note.opening.to)) {
      settings[ADVANCED_KEY] = { ...saved, steps: note.opening.from }
    }
    await tx.league.update({ where: { id: input.leagueId }, data: { settings: settings as Prisma.InputJsonValue } })
    return (restored?.count ?? 0) > 0 ? note.week : null
  })
}

/**
 * A first chop week is being saved on purpose: it becomes the configured week, so the note is dropped. Without this
 * a commissioner who, in a later season, chose the very week the floor had saved would see the old configured week
 * come back. `settings` is the caller's copy; with no note in it nothing is read or written.
 *
 * ⚠ ONE SAVE IS NOT A CHOICE: the floor's own week, sent again in the season it was raised for. Forms send every
 * field, and dropping the note there would make the draft floor the configured week for good, which is the fault
 * this file exists to fix.
 */
export async function forgetFirstChopFloorOnSave(leagueId: string, savedWeek: number, settings: unknown): Promise<void> {
  const note = readFirstChopFloor(settings)
  if (!note) return
  if (savedWeek === note.raisedTo && (await firstChopWeekInEffect(leagueId, note.raisedTo, settings)) === note.raisedTo) return
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM leagues WHERE id = ${leagueId} FOR UPDATE`
    const row = await tx.league.findUnique({ where: { id: leagueId }, select: { settings: true } })
    const current = asRecord(row?.settings)
    if (!(FIRST_CHOP_FLOOR_KEY in current)) return
    delete current[FIRST_CHOP_FLOOR_KEY]
    await tx.league.update({ where: { id: leagueId }, data: { settings: current as Prisma.InputJsonValue } })
  })
}
