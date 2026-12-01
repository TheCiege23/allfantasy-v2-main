/**
 * Position premium — "TE Premium" for every sport (owner, 2026-11-30: "TEP-style presets for other sports", one per
 * sport). A premium multiplies chosen stats for chosen positions before the league's own weights apply, so a
 * defenseman's goal scores 1.5x a forward's. It is stored on the league as `settings.positionPremium` and applied by
 * the one league scorer (`buildLeagueStatScorer`), which matchups, projections, form and trade grades all share.
 *
 * Pure, no imports beyond the soccer position fold.
 */
import { soccerPoolPosition } from '@/lib/draft-room/draftPoolPositionGroups'

export type PositionPremium = {
  /** Positions boosted, in the sport's words (soccer folded to GK/DEF/MID/FWD). */
  positions: string[]
  /** Raw stat keys boosted (the sport config's category keys). */
  stats: string[]
  multiplier: number
}

export type PositionPremiumPreset = { id: string; sport: string; label: string; hint: string; premium: PositionPremium }

export const POSITION_PREMIUM_PRESETS: readonly PositionPremiumPreset[] = [
  {
    id: 'nhl_d_premium', sport: 'NHL', label: 'Defense Premium',
    hint: 'Points (classic) + 1.5x goals, assists and points for defensemen.',
    premium: { positions: ['D'], stats: ['g', 'a', 'pts', 'ppp', 'shp', 'ppg', 'ppa', 'shg', 'sha'], multiplier: 1.5 },
  },
  {
    id: 'nba_big_premium', sport: 'NBA', label: 'Big Man Premium',
    hint: 'Points (classic) + 1.5x rebounds and blocks for centers.',
    premium: { positions: ['C'], stats: ['reb', 'blk'], multiplier: 1.5 },
  },
  {
    id: 'ncaab_big_premium', sport: 'NCAAB', label: 'Big Man Premium',
    hint: 'Points (classic) + 1.5x rebounds and blocks for centers.',
    premium: { positions: ['C'], stats: ['reb', 'blk'], multiplier: 1.5 },
  },
  {
    id: 'mlb_c_premium', sport: 'MLB', label: 'Catcher Premium',
    hint: 'Points (classic) + 1.5x hitting stats (runs, hits, total bases, HR, RBI, walks, steals) for catchers.',
    premium: { positions: ['C'], stats: ['r', 'hr', 'rbi', 'sb', 'tb', 'bb', 'single', 'double', 'triple', 'hbp', 'ibb'], multiplier: 1.5 },
  },
  {
    id: 'soc_def_premium', sport: 'SOCCER', label: 'Defender Premium',
    hint: 'Points (classic) + 1.5x clean sheets, saves and penalty saves for defenders and goalkeepers.',
    premium: { positions: ['DEF', 'GK'], stats: ['clean_sheet_def', 'clean_sheet_gk', 'saves', 'pen_save'], multiplier: 1.5 },
  },
]

/** The league's premium, or null. A malformed setting is ignored rather than guessed at. */
export function readPositionPremium(settings: unknown): PositionPremium | null {
  const s = settings && typeof settings === 'object' && !Array.isArray(settings) ? (settings as Record<string, unknown>).positionPremium : null
  if (!s || typeof s !== 'object') return null
  const p = s as Record<string, unknown>
  const positions = Array.isArray(p.positions) ? p.positions.map((x) => String(x).trim().toUpperCase()).filter(Boolean) : []
  const stats = Array.isArray(p.stats) ? p.stats.map((x) => String(x).trim()).filter(Boolean) : []
  const multiplier = Number(p.multiplier)
  if (!positions.length || !stats.length || !Number.isFinite(multiplier) || multiplier <= 0 || multiplier > 5) return null
  return { positions, stats, multiplier }
}

function positionTokens(sport: string, position: string | null | undefined): string[] {
  const raw = String(position ?? '').trim().toUpperCase()
  if (!raw) return []
  const tokens = raw.split(/[\/,\-\s]+/).filter(Boolean)
  if (String(sport).toUpperCase() !== 'SOCCER') return tokens
  // Soccer feeds spell positions out ("Defender"); fold to GK/DEF/MID/FWD as the draft room does.
  const fold = (t: string) => {
    const f = soccerPoolPosition(t)
    return f === 'GKP' ? 'GK' : f
  }
  return [fold(raw), ...tokens.map(fold)]
}

/** The stat line with the premium applied when this player's position is a premium one; otherwise unchanged. */
export function applyPositionPremium(
  sport: string,
  premium: PositionPremium | null,
  rawStats: Record<string, number>,
  position: string | null | undefined,
): Record<string, number> {
  if (!premium) return rawStats
  const tokens = positionTokens(sport, position)
  if (!tokens.some((t) => premium.positions.includes(t))) return rawStats
  const out = { ...rawStats }
  for (const key of premium.stats) {
    const v = out[key]
    if (typeof v === 'number' && Number.isFinite(v)) out[key] = v * premium.multiplier
  }
  return out
}
