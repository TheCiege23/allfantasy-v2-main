/**
 * TAXI SPOTS AS STARTUP DRAFT ROUNDS (owner, 2026-12-01: "make taxi an option").
 *
 * Off by default, as on Sleeper: a dynasty startup drafts starters + bench, and the taxi squad fills later. A
 * commissioner who turns it on gets one extra startup round per taxi spot, at the END of the draft, and the owner's
 * rule for them (asked 2026-12-01): the last N rounds offer only TAXI-ELIGIBLE players, and each pick in them goes
 * straight onto the team's taxi squad when the draft finishes — nothing lands over the bench limit.
 *
 * "Taxi-eligible" is the draft room's own rookie verdict, the one a rookies-only draft already uses at pick time and
 * in autopick (lib/live-draft-engine/serverRookieStatus.ts). Years of experience cannot be the test: it is on file
 * for under half of NFL and NBA players and for NO NHL, MLB or soccer player (measured 2026-12-01). A league that
 * allows non-rookies on its taxi squad also accepts a player whose known experience is within its taxi limit.
 *
 * Only a plain dynasty league's single startup draft has taxi rounds: not a split startup (its rookie draft is the
 * rookie stash), and not a devy / C2C draft, whose college rounds are also numbered from the last round.
 *
 * Stored on `League.settings.startup_taxi_rounds` (no column, no migration). Pure.
 */

export const STARTUP_TAXI_ROUNDS_KEY = 'startup_taxi_rounds'

export function readStartupTaxiRounds(settings: unknown): boolean {
  return Boolean(settings && typeof settings === 'object' && (settings as Record<string, unknown>)[STARTUP_TAXI_ROUNDS_KEY] === true)
}

/**
 * A PLAIN dynasty league. Devy and C2C leagues are `isDynasty` too, but their college rounds are numbered from the
 * end of the draft, so they never get taxi rounds.
 */
function isPlainDynasty(input: { leagueType?: string | null; isDynasty?: boolean | null }): boolean {
  const type = String(input.leagueType ?? '').trim().toLowerCase()
  return type === 'dynasty' || (type === '' && input.isDynasty === true)
}

/** A dynasty league's startup draft: the first draft, which `createNextLeagueDraft` never labels. */
export function isPlainStartupDraftLabel(draftModeLabel: string | null | undefined): boolean {
  const label = String(draftModeLabel ?? '').trim().toLowerCase()
  return label === '' || label === 'standard' || label === 'startup'
}

/** The last `taxiCount` rounds of a `totalRounds` draft, ascending. */
export function taxiRoundsFor(totalRounds: number, taxiCount: number): number[] {
  const total = Math.max(0, Math.floor(Number(totalRounds) || 0))
  const n = Math.min(total, Math.max(0, Math.floor(Number(taxiCount) || 0)))
  return Array.from({ length: n }, (_, i) => total - n + 1 + i)
}

export type StartupTaxiRoundsInput = {
  settings: unknown
  leagueType?: string | null
  isDynasty?: boolean | null
  taxiSlots?: number | null
  draftModeLabel?: string | null
  rounds: number
  /** The session's devy / C2C config is on: its college rounds own the end of the draft. */
  collegeRoundsEnabled?: boolean
}

/** The taxi rounds of THIS draft, or [] when it has none. */
export function startupTaxiRoundsForDraft(input: StartupTaxiRoundsInput): number[] {
  if (!readStartupTaxiRounds(input.settings)) return []
  const dynasty = isPlainDynasty(input)
  if (!dynasty || input.collegeRoundsEnabled) return []
  if (!isPlainStartupDraftLabel(input.draftModeLabel)) return []
  return taxiRoundsFor(input.rounds, Number(input.taxiSlots ?? 0))
}

/** The player pool a pick in `round` is judged by: a taxi round is rookies-only, every other round is the draft's. */
export function playerPoolForRound(playerPool: unknown, round: number, taxiRounds: readonly number[]): string {
  return taxiRounds.includes(round) ? 'rookies_only' : String(playerPool ?? 'all')
}

/**
 * May this player be picked in a taxi round? `rookie` is the draft room's verdict (true / false / null = unknown).
 * Unknown passes, exactly as it does in a rookies-only draft and in the taxi squad's own validator.
 */
export function taxiRoundEligible(input: {
  rookie: boolean | null
  yearsExp: number | null
  taxiAllowNonRookies: boolean | null | undefined
  taxiYearsLimit: number | null | undefined
}): boolean {
  if (input.rookie !== false) return true
  if (input.taxiAllowNonRookies !== true) return false
  if (input.yearsExp == null) return true
  const limit = Number(input.taxiYearsLimit ?? 0)
  return !(limit > 0 && input.yearsExp > limit)
}

/** Extra startup rounds the option adds: one per taxi spot, when it applies to this league. */
export function startupTaxiExtraRounds(input: Omit<StartupTaxiRoundsInput, 'rounds' | 'draftModeLabel'>): number {
  if (!readStartupTaxiRounds(input.settings)) return 0
  const dynasty = isPlainDynasty(input)
  if (!dynasty || input.collegeRoundsEnabled) return 0
  return Math.max(0, Math.floor(Number(input.taxiSlots ?? 0) || 0))
}
