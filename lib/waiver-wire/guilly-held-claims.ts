/**
 * THE NEXT WAIVER RUN AFTER ONE THAT RAN INSIDE A GUILLY HOLD (2026-12-15).
 *
 * A Guilly league's blind hold (lib/guillotine/blindWaiverCutoff.ts) keeps every claim made since a chop
 * out of the run until the hold ends, so the bids on the chopped team's players settle together. The run
 * still settles the OLDER claims — and having run, it moved `LeagueWaiverState.nextRunAt` to the league's
 * next scheduled run. On a weekly schedule that is a week away:
 *
 *   NFL, default settings. The league's one run is Tuesday 10:00 UTC; the chop lands Wednesday evening US
 *   time. Any claim filed before the chop is due at the first cron tick after it. That run settles it and
 *   moves nextRunAt to NEXT Tuesday. The bids on the chopped players, filed after the chop, come due when
 *   the 24-hour hold ends — but the cron now reads "before nextRunAt" until next Tuesday, when the run is
 *   held again by that week's pending chop. Every chopped roster went out about a week late.
 *
 * So a run that finds a hold in force asks here when it ends, and the next run is the EARLIER of the
 * league's next scheduled run and that instant (waiver-state-service.ts `capNextRunAt`). A league with no
 * hold in force gets null and keeps its schedule exactly as before.
 *
 * It does not wait to see a held claim first. The run that settles the older claims is the first cron
 * tick after the chop, minutes after the players were released; most bids on them are filed later, inside
 * the hold, and they need the same run.
 *
 * 🛑 THE RUN KEY IS ONE PER UTC DAY, AND A SPENT KEY NEVER RUNS AGAIN. The cron's automation job is keyed on
 * the league plus the UTC day of nextRunAt (discoverDueWaiverLeagues.ts). Point nextRunAt at an instant
 * whose day key a finished job already holds and the cron answers "already completed" on every tick —
 * nextRunAt never moves again and the league's waivers stop for good. Two rules follow, and both give the
 * wake-up up rather than risk that:
 *
 *   1. A release on a day whose key is used waits for the first instant of the next UTC day, whose key no
 *      job can hold yet (a job's key is never for a day later than the day it runs).
 *   2. The wake-up is dropped when the league has a scheduled run later the SAME UTC day. The wake-up's
 *      run would spend that day's key, the scheduled run after it would be refused, and the league would
 *      stop there. The scheduled run is then hours away and settles the released claims itself.
 */
import { prisma } from '@/lib/prisma'
import { buildWaiverProcessIdempotencyKey } from '@/lib/automation/jobs/waivers/discoverDueWaiverLeagues'
import { guillotineClaimsReleaseAt, type BlindWaiverLeague } from '@/lib/guillotine/blindWaiverCutoff'

/** The first instant of the UTC day after `at`: the start of the next run-key day. */
export function startOfNextUtcDay(at: Date): Date {
  return new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate() + 1))
}

/** The run that is asking, when it is the cron's job: its key, and whether it is about to finish that job. */
export type OwnWaiverRunKey = {
  key: string | null | undefined
  /** True for a run that settles claims (the job completes and the key is spent); false for a skip (it re-runs). */
  completes: boolean
}

/**
 * Whether a cron run at `at` could not run because its day key is used. Only a key with no job yet, or
 * one whose last run was a skip, is free: a skipped job runs its handler again, every other state either
 * refuses to (completed, failed out) or is not settled yet. Unreadable counts as used — waiting a day is
 * safe, a stuck league is not.
 */
export async function isWaiverRunDayKeyUsed(leagueId: string, at: Date, own?: OwnWaiverRunKey): Promise<boolean> {
  const key = buildWaiverProcessIdempotencyKey(leagueId, at)
  if (own?.key && own.key === key) return own.completes
  try {
    const job = await prisma.automationJob.findUnique({ where: { idempotencyKey: key }, select: { status: true } })
    return job != null && job.status !== 'skipped'
  } catch {
    return true
  }
}

/**
 * The instant the next run must not be later than, or null when no Guilly hold was in force at this run
 * (every non-Guilly league, a manual run, a bye-day hold — see `guillotineClaimsReleaseAt`) or the
 * wake-up has to be given up (rule 2 in the header).
 *
 * `cutoff` and `heldAsOf` are the cutoff this run applied and the instant it was read at, so the release
 * is worked out for the very hold the run saw. `nextScheduledRunAfter` is the league's own schedule.
 */
export async function guillyHoldWakeAt(args: {
  leagueId: string
  league: BlindWaiverLeague
  cutoff: Date | null
  heldAsOf: Date
  own?: OwnWaiverRunKey
  nextScheduledRunAfter: (from: Date) => Date | null
}): Promise<Date | null> {
  if (!args.cutoff) return null
  const releaseAt = await guillotineClaimsReleaseAt(args.leagueId, args.heldAsOf, args.league)
  if (!releaseAt) return null
  const wakeAt = (await isWaiverRunDayKeyUsed(args.leagueId, releaseAt, args.own)) ? startOfNextUtcDay(releaseAt) : releaseAt
  const scheduledAfterWake = args.nextScheduledRunAfter(wakeAt)
  if (
    scheduledAfterWake &&
    buildWaiverProcessIdempotencyKey(args.leagueId, scheduledAfterWake) === buildWaiverProcessIdempotencyKey(args.leagueId, wakeAt)
  ) {
    return null
  }
  return wakeAt
}
