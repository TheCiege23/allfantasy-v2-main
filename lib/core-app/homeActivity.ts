import { rankGroups, type GlanceRow, type HomeGlance } from './homeGlance'
import { rowPriority, type Priority } from './managerPriorities'

export type OfferCount = { id: string; count: number; expiresAt?: number }
export type WaiverWindow = { id: string; claims?: number; runAt?: number }
export type Activity = { offers: OfferCount[]; windows: WaiverWindow[] }
export type ActivityFeed = {
  pendingOffers?: Promise<OfferCount[]>
  nativeActivity?: Promise<Activity>
  waiverWindows?: Promise<WaiverWindow[]>
}

function positive(n: number | undefined): n is number {
  return n != null && Number.isSafeInteger(n) && n > 0
}

export function openOffers(offers: OfferCount[], now: number) {
  const result = new Map<string, { id: string; count: number; priority: Priority }>()
  for (const { id, count, expiresAt } of offers) {
    if (!positive(count) || (expiresAt != null && (!positive(expiresAt) || expiresAt <= now))) continue
    const previous = result.get(id)
    const total = (previous?.count ?? 0) + count
    const earliest = Math.min(previous?.priority.at ?? Infinity, expiresAt ?? Infinity)
    result.set(id, { id, count: total, priority: {
      kind: 'trade', impact: total, kickoff: null, at: Number.isFinite(earliest) ? earliest : null,
    } })
  }
  return result
}

export function activityHref(kind: 'trade' | 'waiver', id: string) {
  return '/core/' + (kind === 'trade' ? 'trades' : 'waivers') + '?league=' + encodeURIComponent(id)
}

/** Rebuild from the original snapshot on each update. A schedule alone never
 * creates work, and a processing estimate never becomes a submission cutoff. */
export function withActivity(base: HomeGlance, activity: Activity, now: number): HomeGlance {
  const offers = openOffers(activity.offers, now)
  const windows = new Map(activity.windows.map(w => [w.id, w]))
  function update(row: GlanceRow): GlanceRow {
    if (row.standing === 'chopped' || row.standing === 'out') return row
    const offer = offers.get(row.id)
    const window = windows.get(row.id)
    if (!offer && !window) return row
    const reasons = [...row.reasons]
    if (offer) reasons.push({ kind: 'trade', count: offer.count, at: offer.priority.at ?? null })
    if (positive(window?.claims)) reasons.push({ kind: 'claims', count: window.claims })
    const runAt = positive(window?.runAt) && window.runAt > now ? window.runAt : null
    const updated = { ...row, reasons, runAt }
    const { kind } = rowPriority(updated, now)
    if (kind === 'trade' || kind === 'waiver') updated.href = activityHref(kind, row.id)
    return updated
  }
  return rankGroups([...base.needs, ...base.set].map(g => ({
    league: update(g.league), islands: g.islands.map(update),
  })), now)
}
