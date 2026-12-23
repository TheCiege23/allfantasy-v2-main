import { Prisma } from '@prisma/client'
import { randomUUID } from 'node:crypto'
import { prisma } from '@/lib/prisma'
import { CURRENT_DRAFT_SESSION_ORDER } from '@/lib/draft-room/currentDraftSession'
import { buildNativeAssetPool, isNativeDispersalLeague } from '@/lib/dispersal-draft/nativeDispersal'
import type { DispersalAsset } from '@/lib/dispersal-draft/types'
import { lotNameEs } from './draftInventory'
import { nativeBoard } from './validateFinalBoard'
import type { SlotOrderEntry } from './types'

export class InventoryConflict extends Error {}

export type InventoryChange = {
  sessionId: string
  version: number
  copies: number
  selections: { key: string; amount?: number }[]
}

export type InventoryView = Omit<InventoryChange, 'selections'> & {
  teams: number
  canDisperse: boolean
  options: { key: string; label: string; labelEs?: string; max?: number; selected: boolean; amount?: number }[]
  unavailable: number
}

const keyFor = (lot: DispersalAsset) => JSON.stringify([lot.sourceRosterId, lot.assetType, lot.pickId ?? null])

// Rebuild the catalog on every save. The browser cannot assign a source, pick reference or owner.
export async function commissionerInventory(leagueId: string, actor: string, change?: InventoryChange): Promise<InventoryView> {
  return prisma.$transaction(async tx => {
    const board = await tx.draftSession.findFirst({
      where: { leagueId }, orderBy: CURRENT_DRAFT_SESSION_ORDER,
      include: { _count: { select: { picks: true } } },
    })
    if (!board || !nativeBoard(board) || board.status !== 'pre_draft' || board.startedAt ||
        board._count.picks || !['snake','linear','auction'].includes(board.draftType) ||
        !['', 'standard', 'dispersal'].includes(board.draftModeLabel ?? '') ||
        await tx.salaryCapLeagueConfig.findUnique({ where: { leagueId }, select: { leagueId: true } }) ||
        !await isNativeDispersalLeague(tx, leagueId)) {
      throw new InventoryConflict('Inventory is available only before an eligible native draft starts.')
    }
    if (change && (change.sessionId !== board.id || change.version !== board.version)) {
      throw new InventoryConflict('The draft changed. Reload inventory before saving.')
    }
    const seats = (Array.isArray(board.slotOrder) ? board.slotOrder : []) as unknown as SlotOrderEntry[]
    const names = new Map(seats.map(s => [s.rosterId, s.displayName || 'Team ' + s.slot]))
    const config = (board.dispersalPoolConfig ?? {}) as Record<string, Prisma.JsonValue>
    const saved = (Array.isArray(config.assets) ? config.assets : []) as unknown as DispersalAsset[]
    const allowed = config.allowedAssetTypes
    const canDisperse = board.draftType !== 'auction' && (!Array.isArray(allowed) || !allowed.length || allowed.includes('dispersal_asset'))
    const pool = canDisperse ? await buildNativeAssetPool(tx, leagueId, [...names.keys()]) : []
    const catalog = new Map(pool.filter(lot => lot.assetType === 'draft_pick' ||
      (lot.assetType === 'faab' && Number.isSafeInteger(lot.faabAmount))).map(lot => [keyFor(lot), lot]))
    const chosen = new Map(saved.map(lot => [keyFor(lot), lot]))
    let copies = board.playerCopies
    if (change) {
      copies = change.copies
      if (!Number.isSafeInteger(copies) || copies < 1 || copies > board.teamCount) {
        throw new InventoryConflict('Choose between one copy and the number of teams.')
      }
      if (!Array.isArray(change.selections) || change.selections.length > catalog.size ||
          saved.some(lot => lot.settled || lot.claimedByRosterId || !lot.isAvailable || lot.assetType === 'player')) {
        throw new InventoryConflict('Inventory is unavailable or already claimed.')
      }
      chosen.clear()
      for (const row of change.selections) {
        const lot = catalog.get(row?.key)
        if (!lot || chosen.has(row.key)) throw new InventoryConflict('Duplicate or unavailable asset. Reload inventory.')
        if (lot.assetType === 'faab') {
          if (!Number.isSafeInteger(row.amount) || row.amount! < 1 || row.amount! > lot.faabAmount!) {
            throw new InventoryConflict('Enter a whole FAAB amount within the available balance.')
          }
          chosen.set(row.key, { ...lot, id: randomUUID(), faabAmount: row.amount })
          continue
        }
        chosen.set(row.key, { ...lot, id: randomUUID() })
      }
      const data: Prisma.DraftSessionUpdateManyMutationInput = { playerCopies: copies, version: { increment: 1 } }
      if (chosen.size || saved.length) {
        const { assets: _old, inventoryOrigin, ...rules } = config
        const origin = inventoryOrigin === 'standard' || inventoryOrigin === 'dispersal' ? inventoryOrigin :
          inventoryOrigin === null ? null : board.draftModeLabel
        data.draftModeLabel = chosen.size ? 'dispersal' : origin
        data.dispersalPoolConfig = chosen.size
          ? { ...rules, inventoryOrigin: origin, assets: [...chosen.values()] } as unknown as Prisma.InputJsonValue
          : Object.keys(rules).length ? rules as Prisma.InputJsonValue : Prisma.DbNull
      }
      const savedBoard = await tx.draftSession.updateMany({
        where: { id: board.id, leagueId, version: board.version, status: 'pre_draft', startedAt: null, picks: { none: {} } },
        data,
      })
      if (savedBoard.count !== 1) throw new InventoryConflict('The draft changed. Reload inventory before saving.')
      await tx.leagueAuditLog.create({ data: {
        leagueId, userId: actor, actionType: 'draft_inventory_updated', entityType: 'draft_session', entityId: board.id,
        beforeState: { copies: board.playerCopies, assets: saved.length },
        afterState: { copies, assets: [...chosen.values()] } as unknown as Prisma.InputJsonValue,
      } })
    }
    const options = [...catalog].map(([key, lot]) => {
      const current = chosen.get(key)
      const original = lot.originalOwnerRosterId && names.get(lot.originalOwnerRosterId)
      const label = lot.assetType === 'faab' ? 'FAAB' : lot.pickLabel + (original ? ' · originally ' + original : '')
      const labelEs = names.get(lot.sourceRosterId) + ' · ' + (lot.assetType === 'faab' ? 'FAAB' :
        lotNameEs(lot) + (original ? ' · del equipo original ' + original : ''))
      return { key, labelEs, label: names.get(lot.sourceRosterId) + ' · ' + label, selected: !!current,
        max: lot.faabAmount, amount: current?.faabAmount }
    })
    return { sessionId: board.id, version: board.version + (change ? 1 : 0), copies, teams: board.teamCount,
      canDisperse, options, unavailable: [...chosen.keys()].filter(k => !catalog.has(k)).length }
  }, { isolationLevel: 'Serializable', timeout: 15000 })
}
