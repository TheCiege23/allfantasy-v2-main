import type { Prisma, DraftPick, DraftSession } from '@prisma/client'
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

// Executed inside the serializable transaction that marks the journal ready.
// A rollback undoes every movement. A ready journal cannot enter this path again.
export async function settleInventory(tx: Prisma.TransactionClient, session: Board & { leagueId: string; picks: DraftPick[] }) {
  const claims = session.picks.filter(isNonplayer)
  if (!claims.length) return
  const { settleReplacementFaab, settleNativeClaimAtPick } = await import('@/lib/dispersal-draft/nativeDispersal')
  for (const pick of claims) {
    const asset = inventoryLot(session, pick)
    if (!asset) throw new Error('Invalid dispersal inventory')
    const input = { leagueId: session.leagueId, asset, claimerRosterId: pick.rosterId }
    if (asset.assetType === 'faab') await settleReplacementFaab(tx, { ...input, native: true })
    else if (!(await settleNativeClaimAtPick(tx, input)).settled) throw new Error('Unsettled dispersal pick')
  }
}
