/**
 * How the adp-refresh heartbeat judges FantasyFootballCalculator's samples (work order 2026-12-12 §2e).
 *
 * Measured on production, 2026-12-12: FFC's dynasty and rookie endpoints ANSWER (meta present,
 * 62 and 61 drafts this season) but publish zero players, every day since at least 2026-11-30,
 * while standard/ppr/half-ppr/2qb return 154–193 players each. FFC lists no one when a format
 * has too few drafts, which is the vendor declining to publish, not its feed failing. That run
 * was recorded as FAILED every day and buried every other signal the heartbeat carries. Dynasty
 * ADP also comes from Sleeper's dynasty boards in the same run.
 *
 * So:
 *   - a format whose request got no answer (no meta) is an ERROR: that is the feed down;
 *   - a format that answered with no players is noted in metadata only;
 *   - if EVERY format that answered came back empty, that is an ERROR: a vendor-wide change
 *     must still alarm;
 *   - a stale sample is a WARNING only during NFL draft season (July–September, UTC). Outside it,
 *     mock drafts dry up and every sample ages past the 7-day window by design; warning on that
 *     would make the run `partial` every day, which the freshness monitor now alerts on.
 */
export type FfcFormatSample = { rows: number; observedThrough: string | null; fresh: boolean; answered?: boolean }

export function isNflDraftSeason(now: Date): boolean {
  const month = now.getUTCMonth() // 0 = January
  return month >= 6 && month <= 8
}

export function ffcHeartbeatFindings(
  byFormat: Record<string, FfcFormatSample> | undefined,
  now: Date = new Date(),
): { errors: string[]; warnings: string[]; emptyButAnswered: string[] } {
  const entries = Object.entries(byFormat ?? {})
  const errors: string[] = []
  const warnings: string[] = []
  const emptyButAnswered: string[] = []
  for (const [format, sample] of entries) {
    // `answered` is absent on rows written before this field existed; observedThrough implies an answer.
    const answered = sample.answered ?? sample.observedThrough != null
    if (sample.rows > 0) {
      if (!sample.fresh && isNflDraftSeason(now)) warnings.push(`FFC ${format} draft sample is stale or undated`)
    } else if (answered) {
      emptyButAnswered.push(format)
    } else {
      errors.push(`FFC ${format} feed did not answer`)
    }
  }
  const answeredCount = entries.filter(([, s]) => s.rows > 0 || (s.answered ?? s.observedThrough != null)).length
  if (answeredCount > 0 && emptyButAnswered.length === answeredCount) {
    errors.push(`FFC answered but published no players in any format (${emptyButAnswered.join(", ")})`)
  }
  return { errors, warnings, emptyButAnswered }
}
