import type { Prisma, DraftPick, DraftSession } from '@prisma/client'
import { inventoryLot, isNonplayer } from './draftInventory'

// Executed inside the serializable transaction that marks the journal ready.
// A rollback undoes every movement. A ready journal cannot enter this path again.
export async function settleInventory(tx: Prisma.TransactionClient, session: DraftSession & { leagueId: string; picks: DraftPick[] }) {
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
