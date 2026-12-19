/**
 * The headline of a league's My team page in plain words (2026-11-13). The owner's ask: users should
 * know what the page is for and exactly what to do. The answer people open it for is "is my lineup
 * OK, and what should I change?" — already answered by the page's one plan (lib/core-app/lineupPlan.ts);
 * this only counts it, so the headline and the list under it can never disagree.
 *
 * Pure, so the rule is testable and the screen stays a renderer.
 */
import { planCount, type LineupPlan } from '@/lib/core-app/lineupPlan'

export type MyTeamHeadline =
  /** Best Ball: the platform picks the scoring lineup, there is nothing to set. */
  | { kind: 'auto' }
  /** Changes worth making: every step and every unfilled seat in the plan. */
  | { kind: 'fix'; count: number }
  /** Nothing certain, but starters listed questionable — have a backup ready. */
  | { kind: 'questionable'; count: number }
  /** Nothing found among the players we could read. */
  | { kind: 'set' }
  /** No starters could be read at all. */
  | { kind: 'unknown' }
  /** A playoff bye this week (owner, 2026-12-19): the lineup does not score, so there is nothing to change. */
  | { kind: 'bye' }

export function myTeamHeadline(input: { bestBall: boolean; plan: LineupPlan | null; playoffBye?: boolean }): MyTeamHeadline {
  if (input.playoffBye) return { kind: 'bye' }
  if (input.bestBall) return { kind: 'auto' }
  if (!input.plan) return { kind: 'unknown' }
  const count = planCount(input.plan)
  if (count > 0) return { kind: 'fix', count }
  return input.plan.watch.length > 0 ? { kind: 'questionable', count: input.plan.watch.length } : { kind: 'set' }
}

/* ── 2026-11-14: each fact once ──────────────────────────────────────────────────────────────── */

/**
 * The time left to the next kickoff, for the top "Next kickoff" number — which replaces the separate
 * countdown card that said the same kickoff a second time. Whole minutes: the number sits beside a
 * clock time, so a ticking second hand adds nothing.
 */
export type KickoffCountdown = { kind: 'started' } | { kind: 'in'; days: number; hours: number; minutes: number }

export function kickoffCountdown(atMs: number, nowMs: number): KickoffCountdown {
  const ms = atMs - nowMs
  if (!(ms > 0)) return { kind: 'started' }
  const total = Math.floor(ms / 60_000)
  return { kind: 'in', days: Math.floor(total / 1440), hours: Math.floor((total % 1440) / 60), minutes: total % 60 }
}

/** The win chance as a whole percent, or null when there is no forecast to read. */
export function winPercent(forecast: { available: boolean; pWin?: number } | null | undefined): number | null {
  if (!forecast || !forecast.available || typeof forecast.pWin !== 'number' || !Number.isFinite(forecast.pWin)) return null
  return Math.round(Math.max(0, Math.min(1, forecast.pWin)) * 100)
}

/** A dynasty team's future picks in one line: how many, and how many are first-rounders. */
export function futurePicksSummary(
  bySeason: Array<{ season: number; picks: Array<{ round: number }> }>,
): { total: number; firstRounders: number; seasons: number } {
  const all = bySeason.flatMap((s) => s.picks)
  return { total: all.length, firstRounders: all.filter((p) => p.round === 1).length, seasons: bySeason.filter((s) => s.picks.length > 0).length }
}
