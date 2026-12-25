/**
 * The client half of `lib/chimmy/planAllowance.ts`: the shape the route sends in
 * `meta.planAllowance`, a validator for it, and the one sentence each state renders as.
 *
 * Kept free of server imports so the drawer can use it. The copy lives HERE, beside the validator,
 * so the answer footer and the composer note cannot describe the same allowance two ways.
 */

import { chimmyAllowanceMessages } from '@/lib/core-app/messages/chimmyTab'
import { messagesFor } from '@/lib/i18n/messages'

/**
 * How many Chimmy answers a day a plan with `ai_chat` includes (AF Pro; owner's decision 2026-09-24).
 *
 * ⚠ THE ONE PLACE THIS NUMBER IS WRITTEN. The allowance counter (`planAllowance.ts`) and the AF Pro
 * catalog description (`lib/monetization/catalog.ts`) both read it, so the price page cannot promise
 * one figure while the counter enforces another. Deliberately NOT env-tunable: an ops variable that
 * silently changes what the pricing page promises is the drift the catalog header already warns about.
 */
export const CHIMMY_PLAN_DAILY_INCLUDED = 100

export type ChimmyPlanAllowanceView = {
  /** Free answers are separate from purchased AF Tokens and subscription answers. */
  kind?: 'free' | 'plan'
  /** True when this answer came out of the allowance; false when it was used up and tokens applied. */
  included: boolean
  planName: string
  used: number
  limit: number
  resetsAt: string
  /** An included answer that was not delivered, handed back. */
  released?: true
}

const isCount = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0

/** Only a well-formed allowance survives; anything else renders nothing rather than a wrong count. */
export function readPlanAllowanceView(value: unknown): ChimmyPlanAllowanceView | null {
  if (!value || typeof value !== 'object') return null
  const v = value as Record<string, unknown>
  if (typeof v.included !== 'boolean') return null
  if (typeof v.planName !== 'string' || !v.planName.trim()) return null
  if (!isCount(v.used) || !isCount(v.limit) || v.limit <= 0) return null
  if (typeof v.resetsAt !== 'string') return null
  return {
    ...(v.kind === 'free' || v.kind === 'plan' ? { kind: v.kind } : {}),
    included: v.included,
    planName: v.planName.trim(),
    used: Math.min(Math.floor(v.used), Math.floor(v.limit)),
    limit: Math.floor(v.limit),
    resetsAt: v.resetsAt,
    ...(v.released === true ? { released: true as const } : {}),
  }
}

/** Under an answer: what this one did to the allowance. */
export function describeAnswerAllowance(view: ChimmyPlanAllowanceView, language?: string | null): string {
  const m = messagesFor(chimmyAllowanceMessages, language)
  if (view.kind === 'free') {
    if (view.released) return m.freeReleased(view.used, view.limit)
    if (view.included) return m.freeIncluded(view.used, view.limit)
    return m.freeSpent(view.limit)
  }
  if (view.released) return m.planReleased(view.used, view.limit, view.planName)
  if (view.included) return m.planIncluded(view.used, view.limit, view.planName)
  return m.planSpent(view.limit, view.planName)
}

/** In the composer, before anything is sent. */
export function describeAllowanceNote(view: ChimmyPlanAllowanceView, tokenCost: number | null, language?: string | null): string {
  const m = messagesFor(chimmyAllowanceMessages, language)
  const left = Math.max(0, view.limit - view.used)
  if (view.kind === 'free') {
    const status = left > 0 ? m.noteFreeLeft(left, view.limit) : m.noteFreeNone(view.limit)
    return status + (tokenCost != null ? m.noteFreeExtra(tokenCost) : '')
  }
  if (left > 0) return m.notePlanLeft(left, view.limit, view.planName) + (tokenCost != null ? m.notePlanAfter(tokenCost) : '')
  return m.notePlanNone(view.limit, view.planName) + (tokenCost != null ? m.notePlanUntil(tokenCost) : '')
}
