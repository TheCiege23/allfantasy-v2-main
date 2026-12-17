import { effectiveRookieDraftOrder } from '@/lib/league-rules-explainer/snapshot'
import { LIVE_ORDER_LABELS } from './rookieLotteryPosts'
import { isSpecialRookieOrderMode, SPECIAL_ROOKIE_ORDER_LABELS } from './specialRookieOrder'

type Change = { field: string; oldValue: string; newValue: string }
type SavedOrder = { mode: unknown; enabled: boolean }

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}

function modeLabel(mode: unknown): string {
  return isSpecialRookieOrderMode(mode) ? SPECIAL_ROOKIE_ORDER_LABELS[mode] : mode === 'reverse_max_pf' ? 'Reverse Max PF' : 'Worst to First'
}

function liveLabel(settings: unknown): string {
  const { nonPlayoff } = record(record(record(record(settings).rookie_draft_order).live).config)
  return nonPlayoff === 'reverse_points_for' || nonPlayoff === 'reverse_record' ? LIVE_ORDER_LABELS[nonPlayoff] : LIVE_ORDER_LABELS.reverse_max_pf
}

/**
 * What the league chat says when the automatic rookie order is saved.
 *
 * The live rookie order and the weighted lottery win over this setting, so in those leagues the note
 * names the order the draft is really seated from, and says nothing when the save does not move it.
 * Naming the saved mode told a live-order league "Worst to First" while lowest max PF picked first.
 */
export function rookieOrderNoticeChanges(input: {
  configMethod: string | null | undefined
  settings: unknown
  before: SavedOrder
  after: SavedOrder
}): Change[] {
  const { settings, before, after } = input
  const saved = record(record(settings).rookie_draft_order)
  const orderBefore = effectiveRookieDraftOrder(input.configMethod, settings)
  const orderAfter = effectiveRookieDraftOrder(input.configMethod, {
    ...record(settings),
    rookie_draft_order: { ...saved, mode: after.mode, enabled: after.enabled },
  })

  const overrides = (order: string | null) => order === 'live' || order === 'weighted_lottery'
  if (overrides(orderBefore) || overrides(orderAfter)) {
    if (orderBefore === orderAfter) return []
    const label = (order: string | null) =>
      order === 'live' ? liveLabel(settings) : order === 'weighted_lottery' ? 'Weighted lottery' : modeLabel(order)
    return [{ field: 'Rookie Draft Order Mode', oldValue: label(orderBefore), newValue: label(orderAfter) }]
  }

  const changes: Change[] = []
  if (before.mode !== after.mode) {
    changes.push({ field: 'Rookie Draft Order Mode', oldValue: modeLabel(before.mode), newValue: modeLabel(after.mode) })
  }
  if (before.enabled !== after.enabled) {
    changes.push({ field: 'Rookie Draft Auto-Order', oldValue: before.enabled ? 'On' : 'Off', newValue: after.enabled ? 'On' : 'Off' })
  }
  return changes
}
