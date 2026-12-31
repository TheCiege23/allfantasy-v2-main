import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * The Stripe side of the ledger, against an in-memory stand-in for the four
 * tables it touches. Proves the two properties that cost money if wrong:
 * a re-delivered invoice never pays twice, and nothing earns before cash unlocks
 * (unless cash starts with the first payment, which is the default since 2026-12-31).
 */

vi.mock('server-only', () => ({}))

type Ref = Record<string, any>
const db = {
  referral: null as Ref | null,
  entries: [] as Ref[],
  /** The live settings row, over the defaults. */
  settings: {} as Ref,
  /** Stripe customer of the person whose code it is, and the cards saved on it. */
  ownerCustomer: null as string | null,
}

vi.mock('@/lib/prisma', () => ({
  prisma: {
    partnerProgramSettings: { upsert: vi.fn(async () => ({ id: 'singleton', commissionBasis: 'net', ...db.settings })) },
    partnerCode: {
      updateMany: vi.fn(async ({ where, data }: { where: Ref; data: Ref }) => {
        const code = db.referral!.partnerCode
        if (where.cashUnlockedAt === null && code.cashUnlockedAt !== null) return { count: 0 }
        db.referral!.partnerCode = { ...code, ...data }
        return { count: 1 }
      }),
    },
    partnerReferral: {
      findUnique: vi.fn(async () => (db.referral ? { ...db.referral, partnerCode: db.referral.partnerCode } : null)),
      count: vi.fn(async () => 0),
      update: vi.fn(async ({ data }: { data: Record<string, any> }) => {
        const r = db.referral!
        for (const [k, v] of Object.entries(data)) {
          if (Array.isArray(v)) r[k] = v // before the 'push' check: every array has one
          else if (v && typeof v === 'object' && 'push' in v) r[k] = [...r[k], v.push]
          else if (v && typeof v === 'object' && 'increment' in v) r[k] = (r[k] ?? 0) + v.increment
          else r[k] = v
        }
        return r
      }),
    },
    partnerCommissionEntry: {
      createMany: vi.fn(async ({ data }: { data: Ref[] }) => {
        let count = 0
        for (const e of data) {
          const dupe = db.entries.some((x) => x.source === e.source && x.sourceRef === e.sourceRef && x.installment === e.installment)
          if (!dupe) { db.entries.push(e); count++ }
        }
        return { count }
      }),
    },
  },
}))

vi.mock('@/lib/subscription/webhookHandlers', () => ({
  invoiceSubscriptionId: () => 'sub_1',
  resolveUserIdFromStripeCustomerId: async () => 'friend-1',
}))

vi.mock('@/lib/monetization/stripeCustomerForUser', () => ({
  findStripeCustomerIdForUser: async () => db.ownerCustomer,
}))

vi.mock('@/lib/monetization/catalog', () => ({
  getMonetizationCatalog: () => ({
    subscriptions: [
      { stripePriceEnvVar: 'STRIPE_PRICE_TEST_SUPREME', planFamily: 'af_supreme', interval: 'month' },
      { stripePriceEnvVar: 'STRIPE_PRICE_TEST_SUPREME_YEAR', planFamily: 'af_supreme', interval: 'year' },
    ],
  }),
}))

process.env.STRIPE_PRICE_TEST_SUPREME = 'price_supreme_m'
process.env.STRIPE_PRICE_TEST_SUPREME_YEAR = 'price_supreme_y'

const stripe = {
  invoicePayments: { list: vi.fn(async () => ({ data: [{ status: 'paid', payment: { type: 'charge', charge: 'ch_1' } }] })) },
  paymentIntents: { retrieve: vi.fn() },
  charges: { retrieve: vi.fn(async () => ({ balance_transaction: { fee: 88 }, payment_method_details: { card: { fingerprint: 'fp_1' } } })) },
  paymentMethods: { list: vi.fn(async () => ({ data: [] as Array<{ card: { fingerprint: string } }> })) },
} as any

const invoice = (id: string, paidAtSec: number, price = 'price_supreme_m', amount = 1999) =>
  ({
    id,
    amount_paid: amount,
    customer: 'cus_1',
    created: paidAtSec,
    status_transitions: { paid_at: paidAtSec },
    lines: { data: [{ pricing: { price_details: { price } } }] },
  }) as any

describe('recordPartnerInvoicePaid', () => {
  beforeEach(() => {
    db.entries = []
    db.settings = {}
    db.ownerCustomer = null
    stripe.paymentMethods.list.mockClear()
    db.referral = {
      id: 'ref_1',
      partnerCodeId: 'code_1',
      status: 'pending',
      flagReasons: [],
      seenPaymentRefs: [],
      paidInvoiceCount: 0,
      commissionMonths: 0,
      firstPaidAt: null,
      cardFingerprint: null,
      plan: null,
      partnerCode: { id: 'code_1', cashUnlockedAt: new Date('2026-10-01T00:00:00Z'), ownerUserId: 'owner-1' },
    }
  })

  it('accrues 10% of the net once, and a re-delivered invoice changes nothing', async () => {
    const { recordPartnerInvoicePaid } = await import('@/lib/partner-codes/ledger')
    const paid = Date.parse('2026-11-05T00:00:00Z') / 1000
    expect(await recordPartnerInvoicePaid(stripe, invoice('in_1', paid))).toBe('accrued')
    expect(await recordPartnerInvoicePaid(stripe, invoice('in_1', paid))).toBe('duplicate')
    expect(db.entries).toHaveLength(1)
    // $19.99 − $0.88 Stripe fee = $19.11; 10% = 191.1¢ = 191,100 millicents.
    expect(db.entries[0].commissionMillicents).toBe(191_100)
    expect(db.referral!.paidInvoiceCount).toBe(1)
  })

  it('with a bar above one, a payment made before cash unlocked earns nothing, but still counts the subscriber', async () => {
    db.settings = { cashThresholdPaidSubs: 10 }
    const { recordPartnerInvoicePaid } = await import('@/lib/partner-codes/ledger')
    const paid = Date.parse('2026-09-15T00:00:00Z') / 1000
    expect(await recordPartnerInvoicePaid(stripe, invoice('in_early', paid))).toBe('before_cash_unlocked')
    expect(db.entries).toHaveLength(0)
    expect(db.referral!.firstPaidAt).toBeInstanceOf(Date)
  })

  it('the first paid subscriber earns from their first payment, and turns cash on', async () => {
    db.referral!.partnerCode.cashUnlockedAt = null
    const { recordPartnerInvoicePaid } = await import('@/lib/partner-codes/ledger')
    const paid = Date.parse('2027-01-05T00:00:00Z') / 1000
    expect(await recordPartnerInvoicePaid(stripe, invoice('in_first', paid))).toBe('accrued')
    expect(db.entries.map((e) => e.commissionMillicents)).toEqual([191_100])
    expect(db.referral!.partnerCode.cashUnlockedAt).toEqual(new Date('2027-01-05T00:00:00Z'))
  })

  it('a first subscriber on a yearly plan pays out all 12 months, not nothing', async () => {
    db.referral!.partnerCode.cashUnlockedAt = null
    const { recordPartnerInvoicePaid } = await import('@/lib/partner-codes/ledger')
    const paid = Date.parse('2027-01-05T00:00:00Z') / 1000
    expect(await recordPartnerInvoicePaid(stripe, invoice('in_year', paid, 'price_supreme_y', 15_999))).toBe('accrued')
    expect(db.entries).toHaveLength(12)
    // $159.99 − $0.88 = $159.11; 10% = $15.911 across the year.
    expect(db.entries.reduce((a, e) => a + e.commissionMillicents, 0)).toBe(1_591_100)
  })

  it("the code owner's own card is flagged: recorded and held, and it does not turn cash on", async () => {
    db.referral!.partnerCode.cashUnlockedAt = null
    db.ownerCustomer = 'cus_owner'
    stripe.paymentMethods.list.mockResolvedValueOnce({ data: [{ card: { fingerprint: 'fp_other' } }, { card: { fingerprint: 'fp_1' } }] })
    const { recordPartnerInvoicePaid } = await import('@/lib/partner-codes/ledger')
    await recordPartnerInvoicePaid(stripe, invoice('in_own', Date.parse('2027-01-05T00:00:00Z') / 1000))
    expect(db.referral!.status).toBe('flagged')
    expect(db.referral!.flagReasons).toEqual(['owner_card'])
    expect(db.referral!.partnerCode.cashUnlockedAt).toBeNull()
  })

  it("someone else's card is not flagged, and a Stripe error in the card check never loses the payment", async () => {
    db.ownerCustomer = 'cus_owner'
    stripe.paymentMethods.list.mockResolvedValueOnce({ data: [{ card: { fingerprint: 'fp_other' } }] })
    const { recordPartnerInvoicePaid } = await import('@/lib/partner-codes/ledger')
    expect(await recordPartnerInvoicePaid(stripe, invoice('in_a', Date.parse('2027-01-05T00:00:00Z') / 1000))).toBe('accrued')
    expect(db.referral!.flagReasons).toEqual([])

    db.referral!.cardFingerprint = null
    stripe.paymentMethods.list.mockRejectedValueOnce(new Error('stripe down'))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(await recordPartnerInvoicePaid(stripe, invoice('in_b', Date.parse('2027-02-05T00:00:00Z') / 1000))).toBe('accrued')
    warn.mockRestore()
  })

  it('the card check runs once per subscriber, not on every renewal', async () => {
    db.ownerCustomer = 'cus_owner'
    const { recordPartnerInvoicePaid } = await import('@/lib/partner-codes/ledger')
    await recordPartnerInvoicePaid(stripe, invoice('in_1', Date.parse('2027-01-05T00:00:00Z') / 1000))
    await recordPartnerInvoicePaid(stripe, invoice('in_2', Date.parse('2027-02-05T00:00:00Z') / 1000))
    expect(stripe.paymentMethods.list).toHaveBeenCalledTimes(1)
  })

  it('a rejected referral earns nothing', async () => {
    db.referral!.status = 'rejected'
    const { recordPartnerInvoicePaid } = await import('@/lib/partner-codes/ledger')
    expect(await recordPartnerInvoicePaid(stripe, invoice('in_2', Date.parse('2026-11-05T00:00:00Z') / 1000))).toBe('rejected')
    expect(db.entries).toHaveLength(0)
  })
})
