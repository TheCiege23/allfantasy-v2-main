// @vitest-environment node
import { describe, expect, it, vi } from "vitest"

/*
 * The hourly pass that asks Stripe about the card plans we have no renewal answer for: bought before
 * the column existed, or so new that no update has arrived since checkout.
 */

vi.mock("server-only", () => ({}))
vi.mock("@/lib/prisma", () => ({ prisma: {} }))
vi.mock("@/lib/stripe-client", () => ({ getStripeClient: () => ({}) }))

import { runRenewalFlagFillPass } from "@/lib/billing/renewalFlagFill"

type Row = { id: string; stripeSubscriptionId: string; cancelAtPeriodEnd: boolean | null }

function fakeDb(rows: Row[]) {
  const findMany = vi.fn(async (_args: { where: Record<string, unknown> }) => rows.map((r) => ({ ...r })))
  const updateMany = vi.fn(async ({ where, data }: { where: { id: string; cancelAtPeriodEnd: null }; data: { cancelAtPeriodEnd: boolean } }) => {
    const row = rows.find((r) => r.id === where.id && r.cancelAtPeriodEnd === where.cancelAtPeriodEnd)
    if (!row) return { count: 0 }
    row.cancelAtPeriodEnd = data.cancelAtPeriodEnd
    return { count: 1 }
  })
  return { db: { userSubscription: { findMany, updateMany } } as never, findMany, rows }
}
const stripeOf = (retrieve: (id: string) => Promise<unknown>) => (() => ({ subscriptions: { retrieve } })) as never
const row = (id: string): Row => ({ id, stripeSubscriptionId: `sub_${id}`, cancelAtPeriodEnd: null })

describe("runRenewalFlagFillPass", () => {
  it("records what Stripe says, and one refusal does not stop the rest", async () => {
    const { db, rows, findMany } = fakeDb([row("a"), row("gone"), row("b"), row("c")])
    const answers: Record<string, unknown> = {
      sub_a: { cancel_at_period_end: false, cancel_at: null },
      sub_b: { cancel_at_period_end: true, cancel_at: null },
      sub_c: { cancel_at_period_end: false, cancel_at: 1_800_000_000 },
    }
    const result = await runRenewalFlagFillPass({
      db,
      stripe: stripeOf(async (id) => answers[id] ?? Promise.reject(new Error("No such subscription"))),
    })
    expect(result).toEqual({ ran: true, candidates: 4, filled: 3, failed: 1 })
    expect(Object.fromEntries(rows.map((r) => [r.id, r.cancelAtPeriodEnd]))).toEqual({ a: false, gone: null, b: true, c: true })
    expect(findMany.mock.calls[0]![0].where).toMatchObject({ source: "stripe", cancelAtPeriodEnd: null })
  })

  it("never overwrites an answer the webhook wrote while it was asking", async () => {
    const { db, rows } = fakeDb([row("a")])
    const result = await runRenewalFlagFillPass({
      db,
      stripe: stripeOf(async () => {
        rows[0]!.cancelAtPeriodEnd = true // the member cancelled just now
        return { cancel_at_period_end: false, cancel_at: null }
      }),
    })
    expect(rows[0]!.cancelAtPeriodEnd).toBe(true)
    expect(result).toMatchObject({ filled: 0, failed: 0 })
  })
})
