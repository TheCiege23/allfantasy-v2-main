import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TOKEN_PACKAGE_SEEDS, TOKEN_REFUND_RULE_SEEDS, TOKEN_SPEND_RULE_SEEDS } from '@/lib/tokens/constants'

/** A table that behaves like Postgres jsonb storage: keys come back in another order. */
const reorder = (v: any): any =>
  v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.entries(v).reverse().map(([k, x]) => [k, reorder(x)]))
    : v

function table(key: string) {
  const rows = new Map<string, any>()
  return {
    rows,
    findMany: vi.fn(async ({ where, select }: any) =>
      [...rows.values()]
        .filter((r) => where[key].in.includes(r[key]))
        .map((r) => reorder(Object.fromEntries(Object.keys(select).map((c) => [c, r[c] ?? null]))))),
    upsert: vi.fn(async ({ where, update, create }: any) => {
      const had = rows.get(where[key])
      rows.set(where[key], had ? { ...had, ...update } : { ...create })
    }),
  }
}

const db = vi.hoisted(() => ({ current: null as any }))
vi.mock('@/lib/prisma', () => ({ prisma: new Proxy({}, { get: (_t, name) => db.current[name] }) }))
vi.mock('@/lib/auth/provenPrivilegedEmail', () => ({ provenPrivilegedEmail: async () => null }))

const TOTAL = TOKEN_PACKAGE_SEEDS.length + TOKEN_SPEND_RULE_SEEDS.length + TOKEN_REFUND_RULE_SEEDS.length
const tables = () => [db.current.tokenPackage, db.current.tokenSpendRule, db.current.tokenRefundRule]
const writes = () => tables().reduce((n, t) => n + t.upsert.mock.calls.length, 0)

/** What a freshly started server does for its first visitor. */
async function firstVisitAfterRestart() {
  vi.resetModules()
  for (const t of tables()) { t.findMany.mockClear(); t.upsert.mockClear() }
  const { TokenSpendService } = await import('@/lib/tokens/TokenSpendService')
  return new TokenSpendService().getBalance('user-1')
}

beforeEach(() => {
  db.current = {
    tokenPackage: table('sku'),
    tokenSpendRule: table('code'),
    tokenRefundRule: table('code'),
    userTokenBalance: { upsert: vi.fn(async () => ({ balance: 7, reservedBalance: 0, lifetimePurchased: 0, lifetimeSpent: 0, lifetimeRefunded: 0, updatedAt: new Date(0) })) },
  }
})

describe('the token price list is kept in line with the code', () => {
  it('fills an empty database with every price', async () => {
    expect((await firstVisitAfterRestart()).balance).toBe(7)
    expect(writes()).toBe(TOTAL)
    const rule = TOKEN_SPEND_RULE_SEEDS[0]!
    expect(db.current.tokenSpendRule.rows.get(rule.code)).toMatchObject({ tokenCost: rule.tokenCost, metadata: rule.metadata, isActive: true })
    expect(db.current.tokenPackage.rows.get(TOKEN_PACKAGE_SEEDS[0].sku)).toMatchObject({ priceUsdCents: TOKEN_PACKAGE_SEEDS[0].priceUsdCents })
  })

  it('writes nothing after a restart when every price is already right', async () => {
    await firstVisitAfterRestart()
    await firstVisitAfterRestart()
    expect(writes()).toBe(0)
    expect(tables().map((t) => t.findMany.mock.calls.length)).toEqual([1, 1, 1])
  })

  it.each([
    ['a changed price', (t: any) => { t.tokenSpendRule.rows.get(TOKEN_SPEND_RULE_SEEDS[3]!.code).tokenCost += 1 }],
    ['a rule someone switched off', (t: any) => { t.tokenSpendRule.rows.get(TOKEN_SPEND_RULE_SEEDS[3]!.code).isActive = false }],
    ['a detail inside the metadata', (t: any) => { t.tokenSpendRule.rows.get(TOKEN_SPEND_RULE_SEEDS[3]!.code).metadata = { ...TOKEN_SPEND_RULE_SEEDS[3]!.metadata, tier: 'other' } }],
    ['an extra key in the metadata', (t: any) => { t.tokenSpendRule.rows.get(TOKEN_SPEND_RULE_SEEDS[3]!.code).metadata = { ...TOKEN_SPEND_RULE_SEEDS[3]!.metadata, extra: 1 } }],
    ['a missing rule', (t: any) => { t.tokenSpendRule.rows.delete(TOKEN_SPEND_RULE_SEEDS[3]!.code) }],
    ['a package price', (t: any) => { t.tokenPackage.rows.get(TOKEN_PACKAGE_SEEDS[1].sku).priceUsdCents = 1 }],
    ['the refund window', (t: any) => { t.tokenRefundRule.rows.get(TOKEN_REFUND_RULE_SEEDS[0]!.code).maxAgeMinutes = 5 }],
  ])('puts back %s, and writes only that row', async (_what, change) => {
    await firstVisitAfterRestart()
    const right = tables().map((t) => structuredClone([...t.rows.entries()].sort()))
    change(db.current)
    await firstVisitAfterRestart()
    expect(writes()).toBe(1)
    expect(tables().map((t) => [...t.rows.entries()].sort())).toEqual(right)
  })

  it('leaves a price that is not in the code alone', async () => {
    await firstVisitAfterRestart()
    db.current.tokenSpendRule.rows.set('retired_rule', { code: 'retired_rule', tokenCost: 9 })
    await firstVisitAfterRestart()
    expect(writes()).toBe(0)
    expect(db.current.tokenSpendRule.rows.get('retired_rule')).toEqual({ code: 'retired_rule', tokenCost: 9 })
  })

  it('writes everything when the current prices cannot be read', async () => {
    await firstVisitAfterRestart()
    db.current.tokenSpendRule.findMany.mockRejectedValue(new Error('read failed'))
    await firstVisitAfterRestart()
    expect(db.current.tokenSpendRule.upsert).toHaveBeenCalledTimes(TOKEN_SPEND_RULE_SEEDS.length)
  })
})
