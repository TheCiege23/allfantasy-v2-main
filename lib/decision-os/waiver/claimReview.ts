import type { WaiverClaimRecommendation } from './decision'
import type { WaiverPool } from './pool'
import type { WaiverWorldFacts } from './loader'
import { isImportedPlatform } from '@/lib/league/isNativeLeague'
import { importedWaiverSettings } from '@/lib/core-app/waiverRowMeta'
import { categorizeWaiverFailure } from './rules'

export type ClaimInput = { addPlayerId: string; dropPlayerId: string | null; faabBid: number | null }
export type PendingClaim = ClaimInput & { status?: string }
export type WaiverReview = {
  leagueId: string
  rosterId: string
  player: string
  position: string
  reason: string
  drop: string | null
  held: number
  limit: number | null
  bid: number | null
  balance: number | null
  priority: number | null
  kind: 'faab' | 'priority' | 'fcfs' | 'unknown'
  pending: number | null
  outstanding: number | null
  imported: boolean
  partial: boolean
  status: 'ready' | 'provider' | 'monitor' | 'blocked'
  message: string
  claim: ClaimInput | null
}

export interface ReviewChecks {
  pending: () => Promise<PendingClaim[]>
  check: (claim: ClaimInput) => Promise<unknown>
}

const unset = 'Check your league settings before making a move.'
const money = (n: number | null): n is number => n != null && Number.isSafeInteger(n) && n >= 0
const refusal = {
  insufficient_faab: 'Check the minimum bid and remaining FAAB.',
  player_locked: 'A player in this move is locked.',
  undroppable: 'The proposed drop is protected.',
  roster_over_limit: 'Choose an eligible drop to make roster space.',
  drop_limit: 'The drop limit has been reached.',
  submission_window_closed: 'Waiver claims are closed right now.',
  claim_limit_exceeded: 'The claim limit has been reached.',
  processing_locked: 'Waiver moves are locked right now.',
  roster_legality: 'Resolve your roster restrictions first.',
  ineligible: 'Eligibility could not be confirmed. Check the waiver wire.',
}

/** Only the top ranked player is checked. The score key is retained for receipts. */
export async function reviewClaim(
  facts: WaiverWorldFacts, pool: WaiverPool, top: WaiverClaimRecommendation, checks: ReviewChecks,
): Promise<WaiverReview> {
  const ctx = pool.claimContext
  if (!ctx || ctx.rosterId !== facts.rosterId) throw new Error('Refresh this roster before reviewing waivers.')
  const imported = isImportedPlatform(ctx.platform)
  const type = facts.settingsKnown && importedWaiverSettings(facts.settings, ctx.platform)
    ? facts.settings.normalizedWaiverType : null
  const kind = type === 'faab' || type === 'fcfs' ? type :
    type && ['rolling', 'standard', 'reverse_standings'].includes(type) ? 'priority' : 'unknown'
  const balance = kind === 'faab' && money(ctx.balance) ? ctx.balance : null
  const bid = balance != null && money(top.faabBid) ? top.faabBid : null
  const addId = ctx.transactionIds.get(top.addPlayerId)
  const needsDrop = ctx.limit != null && ctx.held >= ctx.limit
  const matches = needsDrop && top.dropPlayerName
    ? pool.myRoster.filter(p => p.name === top.dropPlayerName) : []
  const drop = matches.length === 1 && matches[0].slot === 'bench' && !/^Player \S+$/.test(matches[0].name)
    ? matches[0] : null
  const pending = imported ? null : await checks.pending().then(rows =>
    rows.filter(row => row.status == null || row.status === 'pending')).catch(() => null)
  const outstanding = kind === 'faab' && pending && pending.every(c => money(c.faabBid))
    ? pending.reduce((sum, c) => sum + (c.faabBid ?? 0), 0) : null
  const base: WaiverReview = {
    leagueId: facts.leagueId, rosterId: facts.rosterId, player: top.addPlayerName, position: top.position,
    reason: top.reason, drop: drop?.name ?? null, held: ctx.held, limit: ctx.limit, bid, balance, kind,
    priority: kind === 'priority' && money(ctx.priority) && ctx.priority > 0 ? ctx.priority : null,
    imported, pending: pending?.length ?? null, outstanding, partial: pool.poolIncomplete,
    status: 'blocked', message: unset, claim: null,
  }
  const stop = (message: string): WaiverReview => ({ ...base, message })
  if (top.recommendation === 'Monitor') return { ...base, status: 'monitor', message: 'Watch this player. Hold your claim.' }
  if (!imported && pending == null) return stop('Pending claims could not be verified.')
  if (pending?.some(c => c.addPlayerId === addId || c.addPlayerId === top.addPlayerId)) {
    return stop('You already have a pending claim for this player.')
  }
  if (kind === 'unknown') return stop(unset)
  if (kind === 'faab' && (bid == null || balance == null)) return stop('A reliable bid or remaining FAAB is unavailable.')
  if (bid != null && balance != null && bid > balance) return stop('The suggested bid exceeds your balance.')
  if (ctx.limit == null) return stop('Check your roster limit before choosing a drop.')
  if (ctx.held > ctx.limit) return stop('Your roster is over the limit.')
  if (needsDrop && !drop) return stop('Your roster is full. Choose an eligible bench player to drop.')
  if (imported) return { ...base, status: 'provider', message: 'Verify availability, pending claims and eligibility on your league platform. Submit there.' }
  if (!addId) return stop('The player could not be matched to the waiver wire.')
  if (drop && pending?.some(c => c.dropPlayerId === drop.id)) return stop('Another pending claim uses this drop.')
  const claim = { addPlayerId: addId, dropPlayerId: drop?.id ?? null, faabBid: bid }
  try {
    await checks.check(claim)
  } catch (err) {
    return stop(refusal[categorizeWaiverFailure(err instanceof Error ? err.message : '')])
  }
  return { ...base, status: 'ready', claim, message: kind === 'fcfs'
    ? 'Review before confirming. This move may process immediately.'
    : 'Review before confirming. Nothing has been submitted.' }
}

export function describeReview(r: WaiverReview) {
  const resources = r.kind === 'faab' ? [
    r.balance == null ? 'FAAB unknown' : '$' + r.balance + ' remaining',
    r.bid == null ? 'bid unavailable' : '$' + r.bid + ' suggested bid',
    r.outstanding == null ? null : '$' + r.outstanding + ' in pending bids',
  ] : [r.kind === 'priority' ? 'Waiver priority ' + (r.priority ?? 'unknown') : r.kind === 'fcfs' ? 'First come, first served' : 'Waiver rules unknown']
  return [
    r.status === 'ready' || r.status === 'provider' ? 'Review adding ' + r.player : 'Do not submit a claim for ' + r.player,
    r.drop ? 'Drop ' + r.drop + ' if awarded' : r.limit != null && r.held < r.limit ? 'No drop needed' : 'Drop unresolved',
    r.held + '/' + (r.limit ?? '?') + ' roster spots used', ...resources,
    r.pending == null ? 'Pending claims unknown' : r.pending + ' pending claims',
    r.partial ? 'Partial player pool' : null, r.message,
  ].filter(Boolean).join('. ')
}
