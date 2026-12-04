/**
 * Helpers for filtering draft pool rows against starter-eligible positions
 * (`getDraftEligiblePositionsFromPayload` / `starterEligiblePlayerPositionsFromTemplate`), not the full bench/IR union.
 */

import { normalizePositionToken } from '@/lib/auto-sub-lineup-engine/normalize-position'

export function rosterFingerprintFromEligible(eligible: Set<string> | null): string {
  if (!eligible) return 'all'
  return [...eligible].sort().join('|')
}

/** Normalize incoming player positions (PK→K; DEF/ST→DST) before comparing with eligible set. */
export function normalizedPlayerPositionForDraftFilter(raw: string | undefined | null): string {
  const compact = normalizePositionToken(String(raw ?? '').trim()).toUpperCase()
  if (!compact) return ''
  return compact === 'DEF' || compact === 'D/ST' ? 'DST' : compact === 'GK' ? 'GKP' : compact
}

/** A feed's spelled-out position → the roster codes it can fill. */
const FULL_POSITION_WORDS: Record<string, string[]> = {
  GOALKEEPER: ['GKP', 'GK'],
  DEFENDER: ['DEF'],
  MIDFIELDER: ['MID'],
  FORWARD: ['FWD', 'F'],
  ATTACKER: ['FWD'],
}

export function draftPoolRowMatchesEligiblePositions(
  playerPositionRaw: string | undefined | null,
  eligible: Set<string> | null,
  sport?: string | null,
): boolean {
  if (!eligible?.size) return true
  const norm = normalizedPlayerPositionForDraftFilter(playerPositionRaw)
  if (!norm) return false
  if (eligible.has(norm)) return true
  /*
   * 🛑 SOCCER'S FEED SPELLS POSITIONS OUT, AND EVERY ONE WAS REFUSED (2026-11-29). Rolling Insights lists soccer
   * players as "Goalkeeper", "Defender", "Midfielder", "Forward" — 4,334 of 5,071 production soccer rows with a
   * position — and none matched a GKP/DEF/MID/FWD roster, so the pool filter, pick validation, autopick and the
   * queue all treated them as ineligible. "Forward" is FWD in soccer and F in basketball; it matches whichever
   * the roster takes.
   */
  // Football's DEF is a team defense, never a soccer defender.
  const football = ['NFL', 'NCAAF', 'NCAAFB'].includes(String(sport ?? '').toUpperCase())
  const word = football ? undefined : FULL_POSITION_WORDS[norm]
  if (word?.some((code) => eligible.has(code))) return true
  if (['NBA', 'NCAAB'].includes(String(sport ?? '').toUpperCase())) {
    if (norm === 'G' && (eligible.has('PG') || eligible.has('SG'))) return true
    if (norm === 'F' && (eligible.has('SF') || eligible.has('PF'))) return true
    if ((norm === 'PG' || norm === 'SG') && eligible.has('G')) return true
    if ((norm === 'SF' || norm === 'PF') && eligible.has('F')) return true
  }
  if (norm === 'DST' && eligible.has('DEF')) return true
  return false
}

/**
 * Draft queue / autopick: preserve order; drop entries whose position is not starter-eligible.
 * When `draftEligiblePositions` is null, undefined, or empty, returns a copy of `entries` (no gate).
 */
export function filterEntriesByDraftEligiblePositions<T extends { position?: string | null }>(
  entries: readonly T[],
  draftEligiblePositions: Set<string> | null | undefined,
  sport?: string | null,
): T[] {
  if (!draftEligiblePositions?.size) return [...entries]
  return entries.filter((e) => draftPoolRowMatchesEligiblePositions(e.position, draftEligiblePositions, sport))
}
