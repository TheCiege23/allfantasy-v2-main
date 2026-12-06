/**
 * Sport-specific derived labels for unified player product views (DraftRoom, waivers, rosters).
 */

import type { LeagueSport } from '@prisma/client'

/** Rolling Insights soccer position families for UI grouping. */
type SoccerPositionFamily = 'Goalkeeper' | 'Defender' | 'Midfielder' | 'Forward'

const WS = /\s+/g

function normalizeSoccerPositionCode(raw: string | null | undefined): string {
  return String(raw ?? '')
    .trim()
    .replace(WS, ' ')
    .toUpperCase()
}

/**
 * Map pool/API position tokens to a coarse soccer group for filters and stat columns.
 */
export function mapSoccerPositionGroup(position: string | null | undefined): SoccerPositionFamily | null {
  const p = normalizeSoccerPositionCode(position)
  if (!p) return null
  if (p === 'GK' || p === 'GKP' || p.includes('GOALKEEP')) return 'Goalkeeper'
  if (p === 'DEF' || p === 'D' || p.includes('DEFEND')) return 'Defender'
  if (p === 'MID' || p.includes('MIDFIELD')) return 'Midfielder'
  if (p === 'FWD' || p === 'F' || p.includes('FORWARD') || p === 'ST' || p === 'ATT') return 'Forward'
  return null
}

const SOCCER_ROSTER_POSITION_BY_FAMILY: Record<SoccerPositionFamily, string> = {
  Goalkeeper: 'GKP',
  Defender: 'DEF',
  Midfielder: 'MID',
  Forward: 'FWD',
}

/** Accept provider position labels while keeping the more specific codes used by custom slots. */
export function normalizeSoccerRosterPosition(raw: string | null | undefined): string {
  const code = normalizeSoccerPositionCode(raw)
  if (/^[A-Z]{2,3}$/.test(code) && code !== 'GK' && code !== 'ATT') return code
  const family = mapSoccerPositionGroup(code)
  return family ? SOCCER_ROSTER_POSITION_BY_FAMILY[family] : code
}

/** NCAAFB / NFL-adjacent offensive skill buckets (display only). */
type NflLikePositionCategory = 'OFF' | 'DEF' | 'ST' | 'K' | 'DST' | 'IDP' | 'UNK'

export function mapNflLikePositionCategory(
  sport: LeagueSport | string,
  position: string | null | undefined,
): NflLikePositionCategory {
  const s = String(sport).toUpperCase()
  const pos = String(position ?? '')
    .trim()
    .toUpperCase()
  if (!pos) return 'UNK'

  if (s === 'SOCCER') {
    const g = mapSoccerPositionGroup(pos)
    if (g === 'Goalkeeper') return 'UNK'
    return 'OFF'
  }

  if (pos === 'K' || pos === 'PK') return 'K'
  if (pos === 'DST' || pos === 'DEF') return 'DST'
  if (['DE', 'DT', 'LB', 'CB', 'S', 'DL', 'DB', 'INT'].includes(pos) || pos.startsWith('IDP')) return 'IDP'
  if (['QB', 'RB', 'WR', 'TE', 'FB', 'TQB'].includes(pos)) return 'OFF'
  return 'UNK'
}
