/**
 * What makes the nightly draft-pool sweep fail.
 *
 * It used to fail on ANY finding, warnings included. One warning can never clear (it wants both
 * Marvin Harrisons in every pool, and only the Jr. exists in our player data), so the run was red
 * every night whatever the pools looked like, and a real error looked the same as an ordinary night.
 *
 * Owner's decision, 2026-12-24: only errors fail the run. Warnings stay in the report.
 */

export type SweepSeverity = 'error' | 'warning'
export type SweepStatus = 'pass' | 'warn' | 'fail'

export function leagueSweepStatus(findings: ReadonlyArray<{ severity: SweepSeverity }>): SweepStatus {
  if (findings.some((f) => f.severity === 'error')) return 'fail'
  return findings.length > 0 ? 'warn' : 'pass'
}

export type SweepVerdict = {
  passCount: number
  warningOnlyCount: number
  failCount: number
  /** There were pools to judge and none was judged, so the run proved nothing. */
  judgedNothing: boolean
  exitCode: 0 | 1
}

/** `eligible` is how many recent NFL pools the sweep found, before any was left out or read. */
export function sweepVerdict(statuses: ReadonlyArray<SweepStatus>, eligible: number): SweepVerdict {
  const count = (status: SweepStatus) => statuses.filter((s) => s === status).length
  const failCount = count('fail')
  const judgedNothing = eligible > 0 && statuses.length === 0
  return {
    passCount: count('pass'),
    warningOnlyCount: count('warn'),
    failCount,
    judgedNothing,
    exitCode: failCount > 0 || judgedNothing ? 1 : 0,
  }
}
