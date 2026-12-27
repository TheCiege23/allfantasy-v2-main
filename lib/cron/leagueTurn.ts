/**
 * One league's share of a time-boxed phase.
 *
 * A league gets its own limit, clamped to the end of the phase. When the clamp is what stops it, the run
 * ran out of time; the league did nothing wrong. Counting that as a failed league put a random name in
 * the activity import's error list on busy fires, and sent that league to the back of the rotation.
 *
 * `first` is the league that opens the phase. It had all the time there is, so it is never called cut
 * short: a deferred league keeps its place in line, and one that can never finish would open every fire
 * and hold up everyone behind it. (The external-provider phase is shorter than one league's own limit.)
 */
export function leagueTurn(
  now: number,
  ownLimitMs: number,
  phaseEndsAt: number,
  first: boolean,
): { deadline: number; cutShort: boolean } {
  const own = now + ownLimitMs
  return own <= phaseEndsAt ? { deadline: own, cutShort: false } : { deadline: phaseEndsAt, cutShort: !first }
}

/** Thrown by a phase's deadline race, as opposed to anything the league's own work threw. */
export function isDeadlineError(error: unknown): boolean {
  return error instanceof Error && error.message.startsWith('deadline_exceeded:')
}
