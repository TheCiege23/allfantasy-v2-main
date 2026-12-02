/**
 * The RE-ENTRY DRAFT's timing and record (owner, 2026-12-02). Redemption (./redemption.ts) decides WHO comes back;
 * this decides WHEN the comeback runs, and reads back what happened. ./reentryDraftRun.ts does it.
 *
 * WHEN: once the chop BEFORE the redemption week has landed (`GuillotineSeason.currentScoringPeriod` reaches week
 * W − 1, which the chop audit writes for a chop and for a no-chop week alike) and week W has not been chopped yet.
 * The returning team is then counted alive for week W and drafts its roster before week W's games.
 *
 * ONCE: the run is recorded in League.settings under REENTRY_RUN_KEY, keyed by the redemption week, so a score-sync
 * tick that comes back finds it done. A run that found nobody, or found the week already chopped, is recorded too,
 * so it is not retried every tick. Changing the redemption week to one not yet run lets it run for that week.
 *
 * Pure.
 */
import type { GuillotineRedemption } from './redemption'

export const REENTRY_RUN_KEY = 'guillotineReentryRun'

export type ReentryRunStatus = 'opened' | 'nobody' | 'missed'

export type ReentryRun = {
  week: number
  status: ReentryRunStatus
  /** The dispersal draft row the returning teams draft in (scenario 'reentry'). */
  draftId: string | null
  /** The returning teams (`Roster.id`), best total first. */
  rosterIds: string[]
  at: string
}

export function readReentryRun(settings: unknown): ReentryRun | null {
  const raw = settings && typeof settings === 'object' ? (settings as Record<string, unknown>)[REENTRY_RUN_KEY] : null
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>
  if (typeof r.week !== 'number' || !Number.isInteger(r.week)) return null
  const status = r.status === 'opened' || r.status === 'nobody' || r.status === 'missed' ? r.status : null
  if (!status) return null
  return {
    week: r.week,
    status,
    draftId: typeof r.draftId === 'string' ? r.draftId : null,
    rosterIds: Array.isArray(r.rosterIds) ? r.rosterIds.filter((x): x is string => typeof x === 'string') : [],
    at: typeof r.at === 'string' ? r.at : '',
  }
}

export type ReentryDecision = 'off' | 'done' | 'wait' | 'open' | 'missed'

/**
 * What a tick should do. `currentScoringPeriod`: the last week the chop engine recorded (chopped or no chop).
 */
export function reentryDraftDecision(args: {
  redemption: GuillotineRedemption
  run: ReentryRun | null
  currentScoringPeriod: number
  seasonComplete: boolean
}): ReentryDecision {
  const { redemption, run } = args
  if (!redemption.enabled || redemption.week == null) return 'off'
  if (run && run.week === redemption.week) return 'done'
  if (args.seasonComplete) return 'off'
  if (args.currentScoringPeriod >= redemption.week) return 'missed'
  if (args.currentScoringPeriod >= redemption.week - 1) return 'open'
  return 'wait'
}

/** The redemption rule is fixed once its re-entry draft has run (or been recorded as not run) for its week. */
export function redemptionLocked(settings: unknown, redemption: GuillotineRedemption): boolean {
  const run = readReentryRun(settings)
  return run != null && redemption.week != null && run.week === redemption.week
}

/** The players a re-entry draft may offer: on the board, on no team, not on waivers, and not claimed. */
export function filterReentryPool<T extends { playerId?: string | null }>(
  board: readonly T[],
  excluded: ReadonlySet<string>,
): T[] {
  const seen = new Set<string>()
  const out: T[] = []
  for (const entry of board) {
    const id = String(entry.playerId ?? '').trim()
    if (!id || seen.has(id) || excluded.has(id)) continue
    seen.add(id)
    out.push(entry)
  }
  return out
}

/** The returning teams' FAAB: the LOWEST balance among the survivors, so a comeback buys no edge. */
export function reentryFaab(survivorBalances: ReadonlyArray<number | null | undefined>): number {
  const nums = survivorBalances.filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0)
  return nums.length ? Math.min(...nums) : 0
}
