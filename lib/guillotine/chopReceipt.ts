/**
 * The chop receipt (2026-12-02): for a week already chopped, what the chop STORED about itself — when it ran,
 * which tiebreak step decided it, whether the commissioner picked, and the stat corrections that landed after it.
 * Pure and client-safe; the loader is lib/league-specialty/guillotineHome.ts, the page is the Chop page's
 * replayed week (./survivalBoardModel.ts `boardFromHistoryWeek`).
 *
 * Every field comes from a row the chop or the correction handler wrote, and a field with no row is left null
 * rather than guessed:
 *   - `ranAt`             `GuillotineRosterState.choppedAt` (kept across a recovery, ./GuillotineEliminationEngine.ts);
 *   - `tiebreakStepUsed`  the `chop` event on `GuillotineEventLog` (`{ weekOrPeriod, choppedRosterIds,
 *                         tiebreakStepUsed, commissionerOverride }`);
 *   - `corrections`       the `stat_correction` events (./statCorrectionHandler.ts): per team, before → after.
 *
 * ⚠ THE EVENT LOG IS KEYED BY LEAGUE, NOT BY SEASON. A chop event carries no season, so last year's week 3 looks
 * like this year's. It is matched to this season's chop by the teams it chopped AND by time: the engine appends
 * the event seconds after it stamps `choppedAt`, so only an event within CHOP_EVENT_WINDOW_MS of the chop counts.
 * A recovery appends a second event (`tiebreakStepUsed: null`, the original kept on the states); the one nearest
 * the chop is the original.
 */

export type ChopRecord = {
  week: number
  /** When the chop ran (ISO); null when not stored. */
  ranAt: string | null
  /** The tiebreak step that decided the chop; null when no tie needed breaking, or no event matched. */
  tiebreakStepUsed: string | null
  /** The commissioner chose who was chopped (an override, or a commissioner tiebreak). */
  commissionerDecided: boolean
  /** Corrections applied after the chop, per team: the score the chop used and the corrected one. */
  corrections: Array<{ rosterId: string; before: number; after: number }>
  /** When the latest correction landed (ISO); null without one. */
  correctedAt: string | null
  /** The corrected scores would have chopped someone else. The chop stands regardless. */
  chopDisputed: boolean
  wouldHaveChoppedRosterIds: string[]
}

/** The event types read (./GuillotineEventLog.ts; the second is ./statCorrectionHandler.ts `GUILLOTINE_STAT_CORRECTION_EVENT`). */
export const CHOP_EVENT = 'chop'
export const CORRECTION_EVENT = 'stat_correction'

/** How far a `chop` event may sit from the chop's own `choppedAt` and still be that chop's. */
export const CHOP_EVENT_WINDOW_MS = 24 * 60 * 60 * 1000

type When = Date | string | null | undefined

const ms = (d: When): number | null => {
  if (d == null) return null
  const t = new Date(d).getTime()
  return Number.isFinite(t) ? t : null
}
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
const ids = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

export function buildChopRecords(input: {
  /** The league's season; a correction stamped with another season is ignored. Null = unknown. */
  season: number | null
  /** `GuillotineRosterState` rows that were chopped. */
  states: ReadonlyArray<{ rosterId: string; choppedInPeriod: number | null; choppedAt: When }>
  /** `GuillotineEventLog` rows of type `chop` and `stat_correction`. */
  events: ReadonlyArray<{ eventType: string; createdAt: When; metadata: unknown }>
}): ChopRecord[] {
  const byWeek = new Map<number, { rosterIds: Set<string>; ranAt: number | null }>()
  for (const s of input.states) {
    if (s.choppedInPeriod == null) continue
    const w = byWeek.get(s.choppedInPeriod) ?? { rosterIds: new Set<string>(), ranAt: null }
    w.rosterIds.add(s.rosterId)
    const t = ms(s.choppedAt)
    if (t != null && (w.ranAt == null || t < w.ranAt)) w.ranAt = t
    byWeek.set(s.choppedInPeriod, w)
  }

  const records: ChopRecord[] = []
  for (const [week, { rosterIds, ranAt }] of [...byWeek].sort((a, b) => a[0] - b[0])) {
    // The chop event: same week, names one of this week's chopped teams, written at the chop.
    let chop: { meta: Record<string, unknown>; dist: number } | null = null
    if (ranAt != null) {
      for (const e of input.events) {
        if (e.eventType !== CHOP_EVENT) continue
        const meta = obj(e.metadata)
        if (num(meta.weekOrPeriod) !== week || !ids(meta.choppedRosterIds).some((id) => rosterIds.has(id))) continue
        const t = ms(e.createdAt)
        if (t == null) continue
        const dist = Math.abs(t - ranAt)
        if (dist > CHOP_EVENT_WINDOW_MS) continue
        if (!chop || dist < chop.dist) chop = { meta, dist }
      }
    }

    // Corrections: this week, this season, after the chop. Oldest first, so the first `before` and last `after` win.
    const corrections = input.events
      .filter((e) => {
        if (e.eventType !== CORRECTION_EVENT) return false
        const meta = obj(e.metadata)
        if (num(meta.week) !== week) return false
        const season = num(meta.season)
        if (input.season != null && season != null && season !== input.season) return false
        const t = ms(e.createdAt)
        return ranAt == null || (t != null && t >= ranAt)
      })
      .sort((a, b) => (ms(a.createdAt) ?? 0) - (ms(b.createdAt) ?? 0))
    const moved = new Map<string, { before: number; after: number }>()
    for (const e of corrections) {
      const changes = Array.isArray(obj(e.metadata).changes) ? (obj(e.metadata).changes as unknown[]) : []
      for (const c of changes) {
        const row = obj(c)
        const id = typeof row.engineRosterId === 'string' ? row.engineRosterId : null
        const before = num(row.before)
        const after = num(row.after)
        if (!id || before == null || after == null) continue
        const prior = moved.get(id)
        moved.set(id, { before: prior?.before ?? before, after })
      }
    }
    const last = corrections.length ? obj(corrections[corrections.length - 1]!.metadata) : null
    const lastAt = corrections.length ? ms(corrections[corrections.length - 1]!.createdAt) : null
    const step = chop && typeof chop.meta.tiebreakStepUsed === 'string' ? chop.meta.tiebreakStepUsed : null
    records.push({
      week,
      ranAt: ranAt != null ? new Date(ranAt).toISOString() : null,
      tiebreakStepUsed: step,
      commissionerDecided: chop?.meta.commissionerOverride === true || step === 'commissioner',
      corrections: [...moved]
        .filter(([, m]) => Math.abs(m.after - m.before) >= 0.005)
        .map(([rosterId, m]) => ({ rosterId, before: m.before, after: m.after })),
      correctedAt: lastAt != null ? new Date(lastAt).toISOString() : null,
      chopDisputed: last?.chopDisputed === true,
      wouldHaveChoppedRosterIds: last ? ids(last.wouldHaveChoppedRosterIds) : [],
    })
  }
  return records
}
