/**
 * The pick clock by round (step 4b, owner 2026-11-29): "a commish sets the timer to go from 30 minutes to 10 minutes
 * at the start of the 5th round."
 *
 * `DraftSession.timerSeconds` stays the BASE clock — the one every round uses unless a rule says otherwise — so a
 * draft with no rules behaves exactly as before. `DraftSession.timerRules` is a list of `{ fromRound, seconds }`:
 * from that round on, each pick gets `seconds`, until a later rule takes over.
 *
 * Every place that arms the clock for a pick asks this file, so the room, the server and Chimmy agree.
 * No imports: the draft room (a client component) shares it.
 */

export type PickTimerRule = { fromRound: number; seconds: number }

/** The most rules a league can set: plenty for "fast early, slow late" shapes without turning into a table. */
export const MAX_PICK_TIMER_RULES = 5

/** Same ceiling as a custom timer (72h, lib/draft/draftSettingsPolicy.ts). */
const MAX_RULE_SECONDS = 72 * 60 * 60

/**
 * The stored rules, cleaned: whole rounds of at least 2 (round 1 is the base clock), positive whole seconds, one rule
 * per round (the last one written wins), sorted by round, at most {@link MAX_PICK_TIMER_RULES}. Anything else is
 * dropped, so a bad blob means "no rules", never a broken clock.
 */
export function normalizePickTimerRules(raw: unknown, maxRound?: number): PickTimerRule[] {
  if (!Array.isArray(raw)) return []
  const byRound = new Map<number, number>()
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue
    const fromRound = Number((entry as { fromRound?: unknown }).fromRound)
    const seconds = Number((entry as { seconds?: unknown }).seconds)
    if (!Number.isInteger(fromRound) || fromRound < 2) continue
    if (maxRound != null && fromRound > maxRound) continue
    if (!Number.isFinite(seconds) || seconds <= 0) continue
    byRound.set(fromRound, Math.min(MAX_RULE_SECONDS, Math.round(seconds)))
  }
  return [...byRound.entries()]
    .sort((a, b) => a[0] - b[0])
    .slice(0, MAX_PICK_TIMER_RULES)
    .map(([fromRound, seconds]) => ({ fromRound, seconds }))
}

/**
 * The rules a league's NEXT draft starts with, cut to that draft's rounds.
 *
 * The list saved on the league wins (`League.settings.draft_timer_rules`, or the older nested
 * `draftSettings.timerRules`): it is the one the settings screen shows, and an edit made after the last draft
 * finished reaches only it (a finished draft keeps the record it was drafted under). A league that has never
 * saved the list keeps what its last draft ran under.
 *
 * 🛑 A RENEWED REDRAFT LEAGUE LOST ITS ROUND CLOCKS (2026-12-23). Both redraft renewals built next season's draft
 * with no `timerRules` at all, while the league still held the list. The settings screen went on showing
 * "10 minutes from round 5" and every pick of the new draft got the base clock.
 */
export function pickTimerRulesForNewDraft(leagueSettings: unknown, previousDraftRules: unknown, rounds?: number): PickTimerRule[] {
  const asRecord = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
  const settings = asRecord(leagueSettings)
  const saved = settings.draft_timer_rules ?? asRecord(settings.draftSettings).timerRules
  return normalizePickTimerRules(saved ?? previousDraftRules, rounds)
}

/**
 * Seconds on the clock for a pick in `round`. An untimed draft (base null or 0) stays untimed: a rule changes the
 * length of a clock, it does not start one.
 */
export function pickClockSecondsForRound(
  baseSeconds: number | null | undefined,
  rules: unknown,
  round: number,
): number | null {
  if (baseSeconds == null || !Number.isFinite(baseSeconds) || baseSeconds <= 0) return baseSeconds ?? null
  let seconds = baseSeconds
  for (const rule of normalizePickTimerRules(rules)) {
    if (round >= rule.fromRound) seconds = rule.seconds
  }
  return seconds
}

/** The same, for a 1-based overall pick. */
export function pickClockSecondsForOverall(
  baseSeconds: number | null | undefined,
  rules: unknown,
  overall: number,
  teamCount: number,
): number | null {
  const round = teamCount > 0 ? Math.max(1, Math.ceil(overall / teamCount)) : 1
  return pickClockSecondsForRound(baseSeconds, rules, round)
}
