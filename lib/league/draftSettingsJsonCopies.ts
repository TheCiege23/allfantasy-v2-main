/**
 * The draft type's session fields, and the `League.settings` copies of the draft type and pick timer. Pure, and kept
 * out of league-settings-draft-sync.ts (which re-exports both) so the many tests that mock that module still reach
 * them.
 */
import { pickTimerSecondsFromLeagueSettings } from '@/lib/league/league-settings-pick-timer'

export function draftTypeToSessionFields(draftType: string): { draftType: string; thirdRoundReversal: boolean } {
  const x = String(draftType ?? '').trim().toLowerCase()

  // Third-round reversal modifier (both id variants) — snake pick order + 3RR flag
  if (x === '3rd_reversal' || x === 'third_round_reversal') {
    return { draftType: 'snake', thirdRoundReversal: true }
  }

  // Auction and all auction variants (devy_auction, c2c_auction)
  if (x === 'auction' || x.endsWith('_auction')) {
    return { draftType: 'auction', thirdRoundReversal: false }
  }

  // Linear and all linear variants (devy_linear, c2c_linear)
  if (x === 'linear' || x.endsWith('_linear')) {
    return { draftType: 'linear', thirdRoundReversal: false }
  }

  // Execution modes — map to snake pick order; execution flags are stored
  // separately in LeagueSettings.aiAutoPick / League.settings.draft_execution_offline.
  if (x === 'offline' || x === 'auto' || x === 'team') {
    return { draftType: 'snake', thirdRoundReversal: false }
  }

  // Practice + lifecycle aliases with explicit order mode.
  if (
    x === 'mock_linear' ||
    x === 'slow_linear' ||
    x === 'supplemental_linear' ||
    x === 'dispersal_linear' ||
    x === 'mock_draft_linear' ||
    x === 'slow_draft_linear' ||
    x === 'supplemental_draft_linear' ||
    x === 'dispersal_draft_linear'
  ) {
    return { draftType: 'linear', thirdRoundReversal: false }
  }
  if (
    x === 'mock_snake' ||
    x === 'slow_snake' ||
    x === 'supplemental_snake' ||
    x === 'dispersal_snake' ||
    x === 'mock_draft_snake' ||
    x === 'slow_draft_snake' ||
    x === 'supplemental_draft_snake' ||
    x === 'dispersal_draft_snake'
  ) {
    return { draftType: 'snake', thirdRoundReversal: false }
  }

  // Async / practice modes — snake pick order, no 3RR
  if (x === 'mock_draft' || x === 'slow_draft') {
    return { draftType: 'snake', thirdRoundReversal: false }
  }

  // Lifecycle phases — snake pick order by default
  if (x === 'supplemental_draft' || x === 'dispersal_draft' || x === 'rookie_draft' || x === 'startup_draft') {
    return { draftType: 'snake', thirdRoundReversal: false }
  }

  // Snake and all snake variants (devy_snake, c2c_snake) — default pick order
  return { draftType: 'snake', thirdRoundReversal: false }
}

/**
 * The `League.settings` copies of the draft type and pick timer, from the saved LeagueSettings row.
 *
 * 🛑 A DRAFT TYPE OR TIMER CHANGED IN SETTINGS LEFT THESE AT THEIR CREATION VALUES (2026-11-29). The row and the draft
 * session followed the change, but `getDraftConfigForLeague` (the draft-room config, autopick, and the league rules
 * Chimmy and the AI read through canonicalLeagueRules) prefers `settings.draft_type` / `draft_timer_seconds`, so they
 * kept naming the old type and clock. Rounds were already copied (`draft_rounds`); this is the same for the other
 * two. Only the fields the save touched are returned. Pure.
 */
export function draftSettingsJsonCopies(
  ls: { draftType: string; pickTimerPreset?: string | null; pickTimerCustomValue?: number | null },
  touched: { draftType: boolean; timer: boolean },
): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  if (touched.draftType) {
    const { draftType, thirdRoundReversal } = draftTypeToSessionFields(ls.draftType)
    out.draft_type = draftType
    out.draft_third_round_reversal = thirdRoundReversal
  }
  if (touched.timer) {
    out.draft_timer_seconds = pickTimerSecondsFromLeagueSettings(ls.pickTimerPreset as never, ls.pickTimerCustomValue as never)
  }
  return out
}
