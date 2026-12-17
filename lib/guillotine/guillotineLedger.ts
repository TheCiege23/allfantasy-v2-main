/**
 * Chops, player releases, undone chops and re-entries on the platform's event ledger (lib/events).
 *
 * 🛑 NONE OF THEM REACHED IT (Guilly audit, 2026-12-15). `GuillotineEventLog` is the format's own log, and the league
 * activity feed and Decision OS read the platform ledger, so a Guilly season looked like a league where nothing
 * happened but standings. The format log stays what the engine reads (undo, re-entry); this only reports.
 *
 * Roster ids are the season's redraft rosters throughout, as in `competition.champion.crowned`.
 *
 * Best-effort and after the commit: a ledger that is down never stops or undoes a chop. No idempotency key, because the
 * same team can be chopped, put back and chopped again in one week and each of those happened.
 */
import { EVENT, getPlatformEvents } from '@/lib/events'

type Entry = { leagueId: string; week: number; rosterIds: readonly string[] }

async function report(work: () => Promise<unknown>): Promise<void> {
  try {
    await work()
  } catch (error) {
    console.warn('[guillotine] event ledger write skipped', error instanceof Error ? error.message : String(error))
  }
}

const envelope = (entry: Entry, rosterIds: readonly string[]) => ({
  leagueId: entry.leagueId,
  leagueConcept: 'guillotine',
  period: { kind: 'week' as const, index: entry.week },
  actor: { type: 'system' as const },
  source: 'engine:guillotine',
  subjects: rosterIds.map((id) => ({ kind: 'roster' as const, id })),
})

export const recordTeamsEliminated = (entry: Entry & { byCommissioner: boolean }) =>
  report(async () => {
    for (const rosterId of entry.rosterIds) {
      await getPlatformEvents().emit(EVENT.TEAM_ELIMINATED, {
        ...envelope(entry, [rosterId]),
        payload: { leagueId: entry.leagueId, rosterId, week: entry.week, byCommissioner: entry.byCommissioner },
      })
    }
  })

export const recordTeamsReinstated = (entry: Entry & { via: 'undo' | 'reentry' }) =>
  report(async () => {
    for (const rosterId of entry.rosterIds) {
      await getPlatformEvents().emit(EVENT.TEAM_REINSTATED, {
        ...envelope(entry, [rosterId]),
        payload: { leagueId: entry.leagueId, rosterId, week: entry.week, via: entry.via },
      })
    }
  })

/** A chop's or a wipeout's players reaching the pool. A resumed release that had nothing left to drop is not one. */
export const recordRostersReleased = (entry: Entry & { playerCount: number }) =>
  report(async () => {
    if (entry.playerCount <= 0) return
    await getPlatformEvents().emit(EVENT.ROSTER_RELEASED, {
      ...envelope(entry, entry.rosterIds),
      payload: { leagueId: entry.leagueId, rosterIds: [...entry.rosterIds], week: entry.week, playerCount: entry.playerCount },
    })
  })
