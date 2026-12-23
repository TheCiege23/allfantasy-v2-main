import type { DraftSession } from '@prisma/client'
import type { DispersalAsset } from '@/lib/dispersal-draft/types'

type Selection = { playerId?: string | null; rosterId?: string | null; assetType?: string | null }
type Board = Pick<DraftSession, 'draftModeLabel' | 'dispersalPoolConfig' | 'draftType'>

export function hasPlayerCopy(picks: Selection[], playerId: string, rosterId: string, limit = 1) {
  if (!Number.isSafeInteger(limit) || limit < 1 || !playerId.trim()) return false
  const selected = picks.filter(p => p.playerId?.trim() === playerId.trim())
  return selected.length < limit && selected.every(p => p.rosterId && p.rosterId !== rosterId)
}

export function isNonplayer(p: Selection) {
  return ['dispersal_asset', 'pick_slot', 'rookie_pick'].includes(p.assetType ?? '')
}

// Only the server's session inventory can authorize a transfer. The request supplies
// the opaque lot ID, never the amount, source roster, or underlying pick reference.
export function inventoryLot(session: Board, pick: Selection): DispersalAsset | null {
  if (!isNonplayer(pick) || session.draftModeLabel !== 'dispersal' || session.draftType === 'auction') return null
  const config = session.dispersalPoolConfig as { assets?: DispersalAsset[] } | null
  if (!Array.isArray(config?.assets) || !pick.playerId) return null
  const matches = config.assets.filter(a => a?.id === pick.playerId)
  const lot = matches[0]
  if (matches.length !== 1 || !lot || !lot.sourceRosterId || !lot.isAvailable || lot.settled ||
      lot.claimedByRosterId || lot.sourceRosterId === pick.rosterId) return null
  if (lot.assetType === 'draft_pick' && typeof lot.pickId === 'string' && lot.pickId.trim()) return lot
  if (lot.assetType === 'faab' && pick.assetType === 'dispersal_asset' &&
      Number.isSafeInteger(lot.faabAmount) && Number(lot.faabAmount) > 0) return lot
  return null
}

export function lotName(lot: DispersalAsset) {
  return lot.assetType === 'faab' ? lot.faabAmount + ' FAAB' : lot.pickLabel || 'Future pick'
}

export function lotNameEs(lot: DispersalAsset) {
  if (lot.assetType === 'faab') return lotName(lot)
  return lot.pickYear && lot.pickRound
    ? 'Selección de ' + lot.pickYear + ', ronda ' + lot.pickRound
    : lot.pickLabel || 'Selección futura'
}

export function visibleLots(session: Board & { picks: Selection[] }) {
  if (session.draftModeLabel !== 'dispersal') return []
  const assets = (session.dispersalPoolConfig as { assets?: DispersalAsset[] } | null)?.assets
  if (!Array.isArray(assets)) return []
  return assets.filter(a => a?.id && !session.picks.some(p => p.playerId === a.id) &&
    inventoryLot(session, { assetType: 'dispersal_asset', playerId: a.id }))
    .map(a => ({ id: a.id, name: lotName(a), nameEs: lotNameEs(a), sourceRosterId: a.sourceRosterId, originalRosterId: a.originalOwnerRosterId }))
}
