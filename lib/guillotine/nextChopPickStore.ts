import 'server-only'

/**
 * Reads and writes for "Who's next?" (./nextChopPick.ts) and its second pick, "Top scorer" (./pickem.ts, 2026-12-03):
 * the viewer's pick state for the summary, and a pick saved as a league event. The rules live in those two files;
 * this only gathers their inputs. Week scores for the top-scorer pick are read from GuillotinePeriodScore, and only
 * when somebody has made one, so a league that never uses it pays nothing extra.
 */
import { prisma } from '@/lib/prisma'
import { getGuillotineConfig } from './GuillotineLeagueConfig'
import { guillotineFantasyWeekAt } from './lateStartSeats'
import { resolveRosterDisplayNames } from './rosterDisplayNames'
import { appendEvent } from './GuillotineEventLog'
import { latestPicks, nextChopLeaderboard, openPickWeek, pickLockWeek, type NextChopPick } from './nextChopPick'
import { pickemSeasonPoints, pickemStandings, settledWeeks, topScorersByWeek, type PickemBadge } from './pickem'
import { readPeriodWeeks } from './eliminationPeriods'

export const NEXT_CHOP_PICK_EVENT = 'next_chop_pick' as const
export const TOP_SCORER_PICK_EVENT = 'top_scorer_pick' as const
type PickEvent = typeof NEXT_CHOP_PICK_EVENT | typeof TOP_SCORER_PICK_EVENT

export type NextChopPickState = {
  /** The week a pick is open for; null once the chops are over (or the calendar cannot tell). */
  week: number | null
  /**
   * The week the pick locks: `week` itself, or the period's first week in an MLB two-week league (whose
   * picks are keyed by the period's last week, ./eliminationPeriods.ts). Null with `week`.
   */
  locksWeek: number | null
  /** The viewer's team has been chopped, so they play. */
  canPick: boolean
  /** The viewer's pick for the open week. */
  myPick: string | null
  /** The viewer's "Top scorer" pick for the open week (./pickem.ts): the same week, the same lock. */
  myTopPick: string | null
  /** The teams still alive, the ones a pick can name. */
  candidates: Array<{ rosterId: string; name: string }>
  leaderboard: Array<{ rosterId: string; name: string; correct: number; settled: number; isMe: boolean }>
  /** The viewer's last settled pick, so the page can say whether it landed. */
  lastResult: { week: number; pickedName: string; correct: boolean } | null
  /** The viewer's last settled "Top scorer" pick, and who actually scored the most (ties: every tied team). */
  lastTopResult: { week: number; pickedName: string; correct: boolean; topNames: string[] } | null
  /**
   * The Ghost league: the season's pick'em table (./pickem.ts `pickemStandings`) — chop calls plus top-scorer calls
   * as season points, ranks, the chop-call streak and badges — shown to everyone on the Chop page under the
   * graveyard. `me` is the viewer's own row when they are on it.
   */
  ghost: {
    rows: Array<{
      rosterId: string
      name: string
      correct: number
      settled: number
      topCorrect: number
      topSettled: number
      points: number
      rank: number
      streak: number
      bestStreak: number
      badges: PickemBadge[]
      isMe: boolean
    }>
    me: { rank: number; of: number; streak: number; bestStreak: number; points: number; badges: PickemBadge[] } | null
  }
}

type Deps = { now?: () => Date; calendarWeek?: (sport: string, season: number, at: Date) => Promise<number | null> }

async function leagueBasics(leagueId: string) {
  const [league, config, states, rosters] = await Promise.all([
    prisma.league.findUnique({ where: { id: leagueId }, select: { sport: true, season: true, settings: true } }),
    getGuillotineConfig(leagueId),
    prisma.guillotineRosterState.findMany({ where: { leagueId, choppedAt: { not: null } }, select: { rosterId: true, choppedInPeriod: true } }),
    prisma.roster.findMany({ where: { leagueId }, select: { id: true } }),
  ])
  const choppedWeek = new Map(states.filter((s) => s.choppedInPeriod != null).map((s) => [s.rosterId, s.choppedInPeriod as number]))
  const chopped = new Set(states.map((s) => s.rosterId))
  const alive = rosters.map((r) => r.id).filter((id) => !chopped.has(id))
  return { league, config, choppedWeek, chopped, alive, periodWeeks: readPeriodWeeks(league?.settings) }
}

async function pickWeekFor(basics: Awaited<ReturnType<typeof leagueBasics>>, deps: Deps): Promise<number | null> {
  const { league, config } = basics
  if (!league || !config || typeof league.season !== 'number') return null
  const calendar = await (deps.calendarWeek ?? guillotineFantasyWeekAt)(String(league.sport), league.season, (deps.now ?? (() => new Date()))())
  if (calendar == null) return null
  return openPickWeek({ calendarWeek: calendar, eliminationStartWeek: config.eliminationStartWeek, eliminationEndWeek: config.eliminationEndWeek ?? null, periodWeeks: basics.periodWeeks })
}

async function readPicks(leagueId: string, season: number | null, eventType: PickEvent = NEXT_CHOP_PICK_EVENT): Promise<NextChopPick[]> {
  const rows = await prisma.guillotineEventLog.findMany({
    where: { leagueId, eventType, ...(season != null ? { metadata: { path: ['season'], equals: season } } : {}) },
    select: { metadata: true, createdAt: true },
  })
  return rows.flatMap((r) => {
    const m = (r.metadata ?? {}) as Record<string, unknown>
    return typeof m.pickerRosterId === 'string' && typeof m.pickedRosterId === 'string' && typeof m.week === 'number'
      ? [{ pickerRosterId: m.pickerRosterId, pickedRosterId: m.pickedRosterId, week: m.week, at: r.createdAt.toISOString() }]
      : []
  })
}

/**
 * Who scored the most in each settled week that somebody made a top-scorer pick for (./pickem.ts
 * `topScorersByWeek`). No top-scorer picks, or none settled yet: no read at all.
 */
async function readTopByWeek(
  leagueId: string,
  season: number | null,
  topPicks: readonly NextChopPick[],
  choppedWeek: ReadonlyMap<string, number>,
): Promise<Map<number, Set<string>>> {
  const settled = settledWeeks(choppedWeek)
  const weeks = [...new Set(topPicks.map((p) => p.week))].filter((w) => settled.has(w))
  if (weeks.length === 0) return new Map()
  const rows = await prisma.guillotinePeriodScore.findMany({
    where: { leagueId, weekOrPeriod: { in: weeks }, ...(season != null ? { OR: [{ season }, { season: null }] } : {}) },
    select: { rosterId: true, weekOrPeriod: true, periodPoints: true },
  })
  return topScorersByWeek(rows.map((r) => ({ rosterId: r.rosterId, week: r.weekOrPeriod, points: r.periodPoints })), choppedWeek)
}

/**
 * Who has made each pick for `week` (the pick'em reminder, ./pickemReminder.ts): picker roster ids. Throws on a
 * failed read, so the reminder never mistakes "could not read" for "nobody picked".
 */
export async function loadPickersForWeek(leagueId: string, season: number | null, week: number): Promise<{ chop: Set<string>; top: Set<string> }> {
  const [chopPicks, topPicks] = await Promise.all([readPicks(leagueId, season, NEXT_CHOP_PICK_EVENT), readPicks(leagueId, season, TOP_SCORER_PICK_EVENT)])
  const pickers = (picks: NextChopPick[]) => new Set(picks.filter((p) => p.week === week).map((p) => p.pickerRosterId))
  return { chop: pickers(chopPicks), top: pickers(topPicks) }
}

/**
 * Season pick'em points per chopped manager's roster (chops called + top scorers called), for Redemption's first
 * tie-break after total (./redemption.ts `planRedemption`). Never throws: an empty map (no tie-break) on a failed
 * read, because a pick'em read must never stop a comeback.
 */
export async function loadPickemSeasonPoints(leagueId: string, season: number | null): Promise<Map<string, number>> {
  try {
    const [chopPicks, topPicks, states] = await Promise.all([
      readPicks(leagueId, season, NEXT_CHOP_PICK_EVENT),
      readPicks(leagueId, season, TOP_SCORER_PICK_EVENT),
      prisma.guillotineRosterState.findMany({ where: { leagueId, choppedAt: { not: null } }, select: { rosterId: true, choppedInPeriod: true } }),
    ])
    if (chopPicks.length === 0 && topPicks.length === 0) return new Map()
    const choppedWeek = new Map(states.filter((s) => s.choppedInPeriod != null).map((s) => [s.rosterId, s.choppedInPeriod as number]))
    const topByWeek = await readTopByWeek(leagueId, season, topPicks, choppedWeek)
    return pickemSeasonPoints(pickemStandings({ chopPicks, topPicks, choppedWeekByRoster: choppedWeek, topByWeek }))
  } catch {
    return new Map()
  }
}

/** The viewer's "Who's next?" state. Never throws; null when the league has no Guilly config. */
export async function loadNextChopPickState(leagueId: string, viewerRosterId: string | null, deps: Deps = {}): Promise<NextChopPickState | null> {
  try {
    const basics = await leagueBasics(leagueId)
    if (!basics.config) return null
    const season = typeof basics.league?.season === 'number' ? basics.league.season : null
    const [week, picks, topPicks] = await Promise.all([
      pickWeekFor(basics, deps),
      readPicks(leagueId, season, NEXT_CHOP_PICK_EVENT),
      readPicks(leagueId, season, TOP_SCORER_PICK_EVENT),
    ])
    const topByWeek = await readTopByWeek(leagueId, season, topPicks, basics.choppedWeek)
    const board = nextChopLeaderboard(picks, basics.choppedWeek)
    const table = pickemStandings({ chopPicks: picks, topPicks, choppedWeekByRoster: basics.choppedWeek, topByWeek })
    const topIds = [...topByWeek.values()].flatMap((set) => [...set])
    const names = await resolveRosterDisplayNames(leagueId, [
      ...new Set([...basics.alive, ...board.map((r) => r.rosterId), ...table.map((r) => r.rosterId), ...picks.map((p) => p.pickedRosterId), ...topPicks.map((p) => p.pickedRosterId), ...topIds]),
    ])
    const nameOf = (id: string) => names.get(id) ?? 'A team'
    const mine = latestPicks(picks).filter((p) => p.pickerRosterId === viewerRosterId)
    const mineTop = latestPicks(topPicks).filter((p) => p.pickerRosterId === viewerRosterId)
    const choppedWeeks = new Set(basics.choppedWeek.values())
    const settled = mine.filter((p) => choppedWeeks.has(p.week)).sort((a, b) => b.week - a.week)[0]
    const settledTop = mineTop.filter((p) => topByWeek.has(p.week)).sort((a, b) => b.week - a.week)[0]
    const topOfSettled = settledTop ? topByWeek.get(settledTop.week)! : null
    return {
      week,
      locksWeek: week == null ? null : pickLockWeek(week, basics.periodWeeks),
      canPick: !!viewerRosterId && basics.chopped.has(viewerRosterId),
      myPick: week == null ? null : mine.find((p) => p.week === week)?.pickedRosterId ?? null,
      myTopPick: week == null ? null : mineTop.find((p) => p.week === week)?.pickedRosterId ?? null,
      candidates: basics.alive.map((rosterId) => ({ rosterId, name: nameOf(rosterId) })).sort((a, b) => a.name.localeCompare(b.name)),
      leaderboard: board.map((r) => ({ ...r, name: nameOf(r.rosterId), isMe: r.rosterId === viewerRosterId })),
      ghost: (() => {
        const rows = table.map((r) => ({ ...r, name: nameOf(r.rosterId), isMe: r.rosterId === viewerRosterId }))
        const mineRow = rows.find((r) => r.isMe)
        return {
          rows,
          me: mineRow ? { rank: mineRow.rank, of: rows.length, streak: mineRow.streak, bestStreak: mineRow.bestStreak, points: mineRow.points, badges: mineRow.badges } : null,
        }
      })(),
      lastResult: settled ? { week: settled.week, pickedName: nameOf(settled.pickedRosterId), correct: basics.choppedWeek.get(settled.pickedRosterId) === settled.week } : null,
      lastTopResult:
        settledTop && topOfSettled
          ? { week: settledTop.week, pickedName: nameOf(settledTop.pickedRosterId), correct: topOfSettled.has(settledTop.pickedRosterId), topNames: [...topOfSettled].map(nameOf).sort() }
          : null,
    }
  } catch {
    return null
  }
}

export type SavePickResult = { ok: true; week: number } | { ok: false; reason: 'not_chopped' | 'closed' | 'not_alive' }

async function savePick(
  eventType: PickEvent,
  input: { leagueId: string; viewerRosterId: string | null; userId: string; week: number; pickedRosterId: string },
  deps: Deps,
): Promise<SavePickResult> {
  const basics = await leagueBasics(input.leagueId)
  if (!input.viewerRosterId || !basics.chopped.has(input.viewerRosterId)) return { ok: false, reason: 'not_chopped' }
  const week = await pickWeekFor(basics, deps)
  // The week the page offered must still be the open one: a pick made after it started does not count.
  if (week == null || week !== input.week) return { ok: false, reason: 'closed' }
  if (!basics.alive.includes(input.pickedRosterId)) return { ok: false, reason: 'not_alive' }
  await appendEvent(input.leagueId, eventType, {
    season: typeof basics.league?.season === 'number' ? basics.league.season : null,
    week,
    pickerRosterId: input.viewerRosterId,
    pickedRosterId: input.pickedRosterId,
    userId: input.userId,
  })
  return { ok: true, week }
}

/** Save the viewer's pick for the open week. The latest pick before the week starts is the one that counts. */
export async function saveNextChopPick(
  input: { leagueId: string; viewerRosterId: string | null; userId: string; week: number; pickedRosterId: string },
  deps: Deps = {},
): Promise<SavePickResult> {
  return savePick(NEXT_CHOP_PICK_EVENT, input, deps)
}

/**
 * Save the viewer's "Top scorer" pick (./pickem.ts). Exactly the chop pick's rules: a chopped manager, the open
 * week only, a team still alive, the latest pick before the week starts counts.
 */
export async function saveTopScorerPick(
  input: { leagueId: string; viewerRosterId: string | null; userId: string; week: number; pickedRosterId: string },
  deps: Deps = {},
): Promise<SavePickResult> {
  return savePick(TOP_SCORER_PICK_EVENT, input, deps)
}
