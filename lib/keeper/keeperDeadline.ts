import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'

/** Used when the commissioner has set no keeper deadline, or one already in the past. */
export const DEFAULT_KEEPER_WINDOW_MS = 7 * 24 * 60 * 60 * 1000

/**
 * The deadline a keeper window opens with (owner, 2026-12-01, keeper list: "use the commissioner's deadline").
 *
 * 🛑 THE COMMISSIONER'S DEADLINE WAS SAVED AND NEVER READ. Settings write `League.keeperSelectionDeadline`, but the
 * window always opened with "7 days from now", and the lock reads only the window's own deadline. So a commissioner
 * who set "keepers due August 20" had keepers lock a week after the season ended.
 *
 * The commissioner's date wins when it is still ahead. A date already behind (last year's, left in settings) is not a
 * reason to lock a window the moment it opens: that falls back to the 7-day default.
 */
export function keeperWindowDeadline(setting: Date | null | undefined, now: Date = new Date()): Date {
  if (setting instanceof Date && !Number.isNaN(setting.getTime()) && setting.getTime() > now.getTime()) return setting
  return new Date(now.getTime() + DEFAULT_KEEPER_WINDOW_MS)
}

type Db = Pick<Prisma.TransactionClient, 'keeperSelectionSession'>

/**
 * A commissioner who changes the keeper deadline while the window is open moves the window's deadline with it — the
 * lock reads only the window. Only a future date moves it: clearing the setting, or a date already behind, leaves the
 * open window as it is rather than locking everyone's keepers on the next hourly sweep. Returns the windows moved.
 */
export async function applyKeeperDeadlineToOpenWindow(
  leagueId: string,
  setting: Date | null | undefined,
  db: Db = prisma,
  now: Date = new Date(),
): Promise<number> {
  if (!(setting instanceof Date) || Number.isNaN(setting.getTime()) || setting.getTime() <= now.getTime()) return 0
  const moved = await db.keeperSelectionSession.updateMany({
    where: { leagueId, status: 'open' },
    data: { deadline: setting },
  })
  return moved.count
}

type DeadlineDb = Pick<Prisma.TransactionClient, 'keeperSelectionSession' | 'league'>

/**
 * THE keeper deadline for a league, the one the app has (owner, 2026-12-03: "one keeper deadline").
 *
 * The draft settings used to carry a second, commissioner-only "Keeper deadline (ISO)" on the draft session
 * (`DraftSession.keeperConfig.deadline`), unrelated to the league's keeper deadline, and the draft room's keeper
 * lock read that one. Now every reader asks here: the keeper window's deadline when the league has a window (that
 * is the date keepers actually lock on, and settings move it), else the commissioner's `League.keeperSelectionDeadline`.
 * Null when the league has neither.
 */
export async function leagueKeeperDeadline(leagueId: string, db: DeadlineDb = prisma): Promise<Date | null> {
  const window = await db.keeperSelectionSession.findFirst({
    where: { leagueId },
    orderBy: { openedAt: 'desc' },
    select: { deadline: true },
  })
  if (window?.deadline instanceof Date && !Number.isNaN(window.deadline.getTime())) return window.deadline
  const league = await db.league.findUnique({ where: { id: leagueId }, select: { keeperSelectionDeadline: true } })
  const setting = league?.keeperSelectionDeadline
  return setting instanceof Date && !Number.isNaN(setting.getTime()) ? setting : null
}

/** True once the league keeper deadline has passed. No deadline is never locked. */
export function isKeeperDeadlinePassed(deadline: Date | null | undefined, now: Date = new Date()): boolean {
  return deadline instanceof Date && !Number.isNaN(deadline.getTime()) && deadline.getTime() <= now.getTime()
}
