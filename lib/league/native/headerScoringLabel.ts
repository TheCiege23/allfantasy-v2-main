/**
 * The scoring word under a league's name in its header.
 *
 * 🛑 TEN NBA LEAGUES SHOWED "PPR" (production, 2026-11-30). Leagues created in May 2026 saved the football
 * reception format in `League.scoring` whatever their sport, and the header printed it verbatim: an NBA
 * league read "NBA · 2026 · 12 teams · PPR". Points per reception exists only in football, so outside
 * football a reception label reads as what it is there — a points league.
 */
const FOOTBALL = new Set(['NFL', 'NCAAF', 'NCAAFB'])
const RECEPTION_LABEL = /\b(half[\s_-]*ppr|ppr|full[\s_-]*ppr|te[\s_-]*premium|tep)\b/i

export function headerScoringLabel(sport: string | null | undefined, label: string | null | undefined): string | null {
  const text = String(label ?? '').trim()
  if (!text) return null
  if (FOOTBALL.has(String(sport ?? '').trim().toUpperCase())) return text
  return RECEPTION_LABEL.test(text) ? 'Points' : text
}
