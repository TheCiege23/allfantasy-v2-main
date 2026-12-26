/**
 * Position pill counts + filter matching — normalize alias positions (K/PK, DEF/DST).
 */

import { DEFENDER_GROUPS } from '@/lib/draft-room/DraftPlayerSearchResolver'
import { isLikelyIdpFootballPosition } from '@/lib/draft-room/draftSportStatColumns'
import { normalizeToSupportedSport } from '@/lib/sport-scope'

export type DraftPoolPositionCounts = {
  ALL: number
  QB: number
  RB: number
  WR: number
  TE: number
  K: number
  DST: number
  FLEX: number
  IDP: number
  OFFENSE: number
}

function normPos(position: string | null | undefined): string {
  return String(position ?? '')
    .trim()
    .toUpperCase()
}

/** Map feed quirks to canonical buckets for counting. */
function normalizeAliasPosition(position: string | null | undefined): string {
  const p = normPos(position)
  if (p === 'PK') return 'K'
  if (p === 'DEF' || p === 'D/ST' || p === 'DST') return 'DST'
  return p
}

function isFlexEligible(pos: string | null | undefined): boolean {
  const p = normPos(pos)
  return p === 'RB' || p === 'WR' || p === 'TE'
}

function isDstAlias(pos: string | null | undefined): boolean {
  const p = normPos(pos)
  return p === 'DEF' || p === 'DST' || p === 'D/ST'
}

function isKickerAlias(pos: string | null | undefined): boolean {
  const p = normPos(pos)
  return p === 'K' || p === 'PK'
}

/**
 * Soccer's one name per position. Rolling Insights spells positions out ("Goalkeeper", "Defender", "Midfielder",
 * "Forward") where other feeds abbreviate, and the room's GKP/DEF/MID/FWD pills counted 0 of them (2026-11-29).
 * Football's DEF→DST alias must not apply: a soccer DEF is a defender.
 */
const SOCCER_POSITION: Record<string, string> = {
  GOALKEEPER: 'GKP', GK: 'GKP', GKP: 'GKP', G: 'GKP',
  DEFENDER: 'DEF', DEF: 'DEF', D: 'DEF', CB: 'DEF', LB: 'DEF', RB: 'DEF', LWB: 'DEF', RWB: 'DEF',
  MIDFIELDER: 'MID', MID: 'MID', M: 'MID', CM: 'MID', CDM: 'MID', CAM: 'MID', AM: 'MID', DM: 'MID', LM: 'MID', RM: 'MID',
  FORWARD: 'FWD', ATTACKER: 'FWD', FWD: 'FWD', F: 'FWD', ST: 'FWD', CF: 'FWD', LW: 'FWD', RW: 'FWD',
}

export function soccerPoolPosition(position: string | null | undefined): string {
  const p = normPos(position)
  return SOCCER_POSITION[p] ?? p
}

export function poolPlayerMatchesPositionPill(
  rawPosition: string | null | undefined,
  pillValue: string,
  opts?: { sport?: string; formatType?: string },
): boolean {
  const v = String(pillValue ?? '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '_')
  const pos = normPos(rawPosition)
  const canon = normalizeAliasPosition(rawPosition)
  const sport = opts?.sport ? normalizeToSupportedSport(opts.sport) : 'NFL'
  const fmt = String(opts?.formatType ?? '').toUpperCase()
  const idpMode = (sport === 'NFL' || sport === 'NCAAF') && (fmt === 'IDP' || fmt === 'DYNASTY_IDP')

  if (v === 'ALL') return true

  // The count on a defender button is the list the button shows.
  if (idpMode && DEFENDER_GROUPS[v]) return DEFENDER_GROUPS[v].has(pos)

  if (sport === 'SOCCER') return soccerPoolPosition(pos) === soccerPoolPosition(v)

  if (v === 'FLEX') return isFlexEligible(pos)

  if (v === 'IDP_FLEX') {
    return (
      isLikelyIdpFootballPosition(pos) &&
      !isDstAlias(pos) &&
      pos !== 'QB' &&
      pos !== 'RB' &&
      pos !== 'WR' &&
      pos !== 'TE' &&
      pos !== 'K' &&
      pos !== 'PK'
    )
  }

  if (v === 'OFFENSE') {
    return (
      pos === 'QB' ||
      pos === 'RB' ||
      pos === 'WR' ||
      pos === 'TE' ||
      isKickerAlias(pos) ||
      isDstAlias(pos)
    )
  }

  if (v === 'DEF' || v === 'DST' || v === 'D/ST') {
    return isDstAlias(pos)
  }

  if (v === 'K') {
    return isKickerAlias(pos)
  }

  if (v === 'IDP' && idpMode) {
    return isLikelyIdpFootballPosition(pos) && !isFlexEligible(pos) && !isDstAlias(pos) && pos !== 'QB'
  }

  return canon === v || pos === v
}

type PositionCountPlayerLike = { position?: string | null }

export function getDraftRoomPositionGroupCounts(
  players: PositionCountPlayerLike[],
  opts?: { sport?: string; formatType?: string },
): DraftPoolPositionCounts {
  const out: DraftPoolPositionCounts = {
    ALL: players.length,
    QB: 0,
    RB: 0,
    WR: 0,
    TE: 0,
    K: 0,
    DST: 0,
    FLEX: 0,
    IDP: 0,
    OFFENSE: 0,
  }

  for (const p of players) {
    const raw = p.position
    const pos = normPos(raw)
    if (pos === 'QB') out.QB += 1
    if (pos === 'RB') out.RB += 1
    if (pos === 'WR') out.WR += 1
    if (pos === 'TE') out.TE += 1
    if (isKickerAlias(raw)) out.K += 1
    if (isDstAlias(raw)) out.DST += 1
    if (isFlexEligible(raw)) out.FLEX += 1
    if (isLikelyIdpFootballPosition(raw ?? undefined) && !isDstAlias(raw) && pos !== 'QB' && !isFlexEligible(raw)) {
      out.IDP += 1
    }
    if (
      pos === 'QB' ||
      pos === 'RB' ||
      pos === 'WR' ||
      pos === 'TE' ||
      isKickerAlias(raw) ||
      isDstAlias(raw)
    ) {
      out.OFFENSE += 1
    }
  }

  void opts
  return out
}
