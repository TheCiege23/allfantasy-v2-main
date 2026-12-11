import { acquisitionSafety } from '@/lib/trade-intel/pirate'
import type { FormatValueModel } from './types'

const object = (v: unknown): Record<string, unknown> | null =>
  v != null && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null
const values = (v: unknown): Array<number | null> | null =>
  Array.isArray(v) && v.every((x) => x == null || (typeof x === 'number' && Number.isFinite(x))) ? v as Array<number | null> : null

export const pirateModel: FormatValueModel = {
  formatId: 'pirate_vampire', label: 'Pirate',
  adjust(input) {
    const receiver = object(input.acquiringTeamState)
    const protectedValues = values(receiver?.protectedValues)
    if (!protectedValues) return null
    const safety = acquisitionSafety({ incomingValue: input.base, protectedValues, protectionSlots: typeof receiver?.protectionLimit === 'number' ? receiver.protectionLimit : undefined })
    if (!safety) return null
    const displaced = safety.displaces ?? 0
    return {
      multiplier: safety.protectable ? Math.max(0, 1 - displaced / input.base) : 0.5,
      reason: safety.basis,
    }
  },
  canTrade(input) {
    const giver = object(input.teamState)
    const receiver = object(input.acquiringTeamState)
    const policy = giver?.tradePolicy ?? receiver?.tradePolicy
    const asset = object(input.assetState)
    if (policy === 'disabled') return { ok: false, reason: 'Voluntary trades are disabled in this Pirate League.' }
    if (asset?.reservedByPirateClaim === true) return { ok: false, reason: 'This player is reserved by an active Pirate claim.' }
    if (policy === 'open') return { ok: true }
    if (policy === 'protected_only_always' || (policy === 'protected_only' && (giver?.inLockWindow === true || receiver?.inLockWindow === true))) {
      return asset?.protectedForThisPeriod === true
        ? { ok: true }
        : { ok: false, reason: 'Only protected players can be exchanged during the active matchup.' }
    }
    if (giver?.inLockWindow === true || receiver?.inLockWindow === true) {
      return { ok: false, reason: 'Trading is locked until this scoring period ends.', reasonCode: 'pirate.locked' }
    }
    return { ok: true }
  },
}
