import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/prisma', () => ({ prisma: { userSubscription: { findMany: vi.fn(async () => { throw new Error('db down') }) } } }))

import { heldSkusOf, readBillingSummary, summarizeBillingRows, type BillingRow } from '@/lib/subscription/billingSummary'

/*
 * The per-subscription view Settings › Billing reads. The entitlement snapshot is one merged answer
 * for gating; these are the facts it merges away.
 */
const NOW = new Date('2026-12-23T12:00:00Z')
const at = (iso: string) => new Date(iso)

const row = (over: Partial<BillingRow>): BillingRow => ({
  sku: 'af_pro_monthly',
  status: 'active',
  source: 'stripe',
  stripeCustomerId: 'cus_1',
  currentPeriodEnd: at('2027-01-15T00:00:00Z'),
  gracePeriodEnd: null,
  expiresAt: null,
  cancelAtPeriodEnd: null,
  plan: { code: 'af_pro' },
  ...over,
})

describe('summarizeBillingRows', () => {
  it('describes a live card subscription without promising a renewal', () => {
    const { lines, hasStripeCustomer } = summarizeBillingRows([row({})], NOW)
    expect(lines).toEqual([
      {
        sku: 'af_pro_monthly',
        planFamily: 'af_pro',
        interval: 'month',
        store: 'stripe',
        state: 'active',
        periodEnd: '2027-01-15T00:00:00.000Z',
        graceEnd: null,
        // The store has not said, so neither do we.
        renews: null,
      },
    ])
    expect(hasStripeCustomer).toBe(true)
  })

  it('keeps a plan whose payment failed — the snapshot drops it, and its owner is not on the free plan', () => {
    const { lines } = summarizeBillingRows(
      [row({ status: 'past_due', gracePeriodEnd: at('2026-12-20T00:00:00Z'), currentPeriodEnd: at('2027-01-02T00:00:00Z') })],
      NOW,
    )
    expect(lines.map((l) => [l.planFamily, l.state])).toEqual([['af_pro', 'past_due']])
    expect(heldSkusOf({ lines, hasStripeCustomer: true })).toEqual([])
  })

  it('reports grace while the extra days are still running', () => {
    const { lines } = summarizeBillingRows([row({ status: 'past_due', gracePeriodEnd: at('2026-12-28T00:00:00Z') })], NOW)
    expect(lines[0]).toMatchObject({ state: 'grace', graceEnd: '2026-12-28T00:00:00.000Z' })
  })

  it('knows a cancelled plan running out its paid period will not renew', () => {
    const { lines } = summarizeBillingRows(
      [row({ sku: 'af_commissioner_yearly', status: 'canceled', source: 'google_play', stripeCustomerId: null, plan: { code: 'af_commissioner' } })],
      NOW,
    )
    expect(lines[0]).toMatchObject({ state: 'active', store: 'google_play', interval: 'year', renews: false })
  })

  it('says a plan renews only when the store said so', () => {
    const renews = (over: Partial<BillingRow>) => summarizeBillingRows([row(over)], NOW).lines[0]!.renews
    expect(renews({ cancelAtPeriodEnd: false })).toBe(true)
    // Cancelled in the billing portal: still active, still paid up, and it stops at the period end.
    expect(renews({ cancelAtPeriodEnd: true })).toBe(false)
    expect(renews({ cancelAtPeriodEnd: null })).toBeNull()
    // A cancelled status or a reward outranks a flag left over from before.
    expect(renews({ cancelAtPeriodEnd: false, status: 'canceled' })).toBe(false)
    expect(renews({ cancelAtPeriodEnd: false, source: 'referral_reward' })).toBe(false)
  })

  it('does not promise a renewal while a payment is failing, or with no date to put on it', () => {
    const grace = summarizeBillingRows([row({ cancelAtPeriodEnd: false, status: 'past_due', gracePeriodEnd: at('2026-12-28T00:00:00Z') })], NOW)
    expect(grace.lines[0]).toMatchObject({ state: 'grace', renews: null })
    // `expiresAt` is a hard stop: the plan ends there even if the store never sent a cancellation.
    const hardStop = summarizeBillingRows([row({ cancelAtPeriodEnd: false, expiresAt: at('2027-01-10T00:00:00Z') })], NOW)
    expect(hardStop.lines[0]).toMatchObject({ periodEnd: '2027-01-10T00:00:00.000Z', renews: null })
    expect(summarizeBillingRows([row({ cancelAtPeriodEnd: false, currentPeriodEnd: null })], NOW).lines[0]!.renews).toBeNull()
  })

  it('treats a reward as unbilled and not renewing, with no card behind it', () => {
    const summary = summarizeBillingRows([row({ source: 'referral_reward', stripeCustomerId: null })], NOW)
    expect(summary.lines[0]).toMatchObject({ store: 'reward', renews: false })
    expect(summary.hasStripeCustomer).toBe(false)
  })

  it('leaves expired rows out, but still knows a card is on file', () => {
    const summary = summarizeBillingRows([row({ status: 'canceled', currentPeriodEnd: at('2026-09-04T00:00:00Z') })], NOW)
    expect(summary.lines).toEqual([])
    expect(summary.hasStripeCustomer).toBe(true)
  })

  it('does not call a plan past due because an OLDER row for it failed while a newer one is live', () => {
    const { lines } = summarizeBillingRows(
      [
        row({ status: 'past_due', currentPeriodEnd: at('2027-01-02T00:00:00Z'), gracePeriodEnd: at('2026-12-01T00:00:00Z') }),
        row({ sku: 'af_pro_yearly' }),
      ],
      NOW,
    )
    expect(lines.map((l) => [l.sku, l.state])).toEqual([['af_pro_yearly', 'active']])
  })

  it('falls back to the plan code for a row with no SKU', () => {
    const { lines } = summarizeBillingRows([row({ sku: null, plan: { code: 'af_supreme' } })], NOW)
    expect(lines[0]).toMatchObject({ sku: null, planFamily: 'af_supreme', interval: null })
  })

  it('lists live plans before paused ones', () => {
    const { lines } = summarizeBillingRows(
      [
        row({ sku: 'af_commissioner_monthly', status: 'past_due', gracePeriodEnd: at('2026-12-01T00:00:00Z'), plan: { code: 'af_commissioner' } }),
        row({}),
      ],
      NOW,
    )
    expect(lines.map((l) => l.state)).toEqual(['active', 'past_due'])
  })
})

describe('readBillingSummary', () => {
  it('answers null when the read fails — unknown, never "no subscriptions"', async () => {
    expect(await readBillingSummary('u1', NOW)).toBeNull()
    expect(heldSkusOf(null)).toEqual([])
  })
})
