// @vitest-environment node
import { createHmac, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { afterAll, describe, expect, it, vi } from 'vitest'
import type { NextRequest } from 'next/server'
import { PrismaClient } from '@prisma/client'
import { readDuesConfig, rolloverDues, teamPaid } from '@/lib/dues/duesTracker'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('next-auth', () => ({ getServerSession: async () => ({ user: { id: 'ls-commissioner' } }) }))
vi.mock('@/lib/league/commissionerAccess', () => ({ commissionerAccessResponse: async () => null }))
vi.mock('@/lib/dues/duesChat', () => ({ postDuesPaidToLeagueChat: vi.fn() }))
vi.mock('@/lib/prisma', () => ({ prisma: db }))

const enabled = process.env.RUN_LS_DB === '1'
const target = process.env.DATABASE_URL
if (enabled && (!target || !/^postgresql:\/\/audit_user:\w+@127\.0\.0\.1:\d+\/leaguesafe_test$/.test(target))) {
  throw new Error('Use only the dedicated disposable local LeagueSafe test database.')
}
const db = new PrismaClient({ datasourceUrl: enabled ? target : undefined })
afterAll(async () => { vi.unstubAllEnvs(); await db.$disconnect() })

describe.skipIf(!enabled)('LeagueSafe signed inbound and Finance routes on PostgreSQL', () => {
  it('isolates season balances, validates split totals, reverses refunds and survives rollover and retries', async () => {
    const secret = randomUUID()
    vi.stubEnv('LS_INBOUND_SECRET', secret)
    vi.stubEnv('LS_SENDER_DOMAINS', 'leaguesafe.com')
    vi.stubEnv('LS_AUTO_PROCESS', undefined)
    const { POST: inbound } = await import('@/app/api/integrations/leaguesafe/inbound/route')
    const { POST: finance, GET: view } = await import('@/app/api/commissioner/leagues/[leagueId]/leaguesafe/route')
    const { postDuesPaidToLeagueChat } = await import('@/lib/dues/duesChat')
    await db.tenant.create({ data: { id: 'allfantasy', slug: 'allfantasy', name: 'Local test' } })
    const owner = await db.appUser.create({ data: { id: 'ls-commissioner', username: 'ls-fixture' } })
    const league = await db.league.create({ data: {
      userId: owner.id, platform: 'manual', platformLeagueId: 'ls-fixture', season: 2026, isDynasty: true,
      teams: { create: { externalId: 'ls-one', teamName: 'Test Team', ownerName: 'Sample Payer' } },
    }, include: { teams: true } })
    const team = league.teams[0]!.id
    const ctx = { params: Promise.resolve({ leagueId: league.id }) }
    const action = async (data: object, status = 200) => {
      const res = await finance(new Request('http://localhost/', { method: 'POST', body: JSON.stringify(data) }) as NextRequest, ctx)
      expect(res.status).toBe(status)
      return res.json()
    }
    const config = async () => readDuesConfig(((await db.league.findUniqueOrThrow({ where: { id: league.id } })).settings as any).dues_tracker)
    async function deliver(messageId: string, kind = 'payment-received') {
      let rawBody = readFileSync('__tests__/fixtures/leaguesafe/' + kind + '.eml', 'utf8')
      if (kind === 'league-refund') {
        const [headers, body] = rawBody.split(/\r?\n\r?\n/)
        rawBody = headers + '\r\n\r\n' + Buffer.from(Buffer.from(body!, 'base64').toString().replaceAll('Sample Owner', 'Sample Payer')).toString('base64')
      }
      const body = JSON.stringify({ messageId, rawBody, receivedAt: '2027-01-02T00:00:00Z' })
      const ts = String(Math.floor(Date.now() / 1000))
      const signature = 'v1=' + createHmac('sha256', secret).update(ts + '.').update(body).digest('hex')
      return inbound(new Request('http://localhost/', { method: 'POST', body, headers: {
        'x-ls-timestamp': ts, 'x-ls-signature': signature, 'content-type': 'application/json',
      } }))
    }
    const connect = { action: 'connect', lsLeagueName: 'Sample League', duesAmount: 6.25 }
    await action(connect)
    expect((await deliver('a1')).status).toBe(202)
    expect((await deliver('a1')).status).toBe(200)
    expect(await db.duesLedgerEntry.count()).toBe(1)
    const initial = await (await view({} as NextRequest, ctx)).json()
    const memberId = initial.members[0].id
    expect(initial.season).toBe(2026)
    expect((await config()).entries).toEqual([])
    const receiptId = initial.members[0].receipts[0].id
    const allocate = (splits: unknown[], status = 200) => action({ action: 'allocate', receiptId, splits }, status)
    await allocate([{ season: 2027, amountCents: 1200 }], 400)
    await allocate([{ season: 2027, amountCents: 625 }, { season: 2027, amountCents: 625 }], 400)
    await allocate([{ season: 2027, amountCents: 1250 }])
    await action({ action: 'match', memberId, teamId: team })
    expect(teamPaid(await config(), team, 2026, true)).toBe(false)
    expect(teamPaid(await config(), team, 2027, true)).toBe(true)
    expect(postDuesPaidToLeagueChat).not.toHaveBeenCalled()
    await allocate([{ season: 2026, amountCents: 625 }, { season: 2027, amountCents: 625 }])
    expect((await config()).entries[0]?.paidSeasons).toEqual([2026, 2027])
    expect(postDuesPaidToLeagueChat).toHaveBeenCalledOnce()
    expect((await deliver('a2', 'league-refund')).status).toBe(202)
    expect((await config()).entries[0]?.paidSeasons).toEqual([2027])
    const current = await db.league.findUniqueOrThrow({ where: { id: league.id } })
    const settings = current.settings as any
    await db.league.update({ where: { id: league.id }, data: { season: 2027, settings: {
      ...settings, dues_tracker: rolloverDues(settings.dues_tracker, 2027),
    } } })
    expect((await config()).entries[0]?.paid).toBe(true)
    await action({ ...connect, collectionSeason: 2028 })
    expect((await deliver('a3')).status).toBe(202)
    expect((await config()).entries[0]?.paidSeasons).toEqual([2027, 2028])
    expect((await deliver('a2', 'league-refund')).status).toBe(200)
    expect(await db.duesLedgerEntry.count()).toBe(3)
    expect((await config()).entries[0]?.paidSeasons).toEqual([2027, 2028])
    await action({ action: 'match', memberId, teamId: null })
    expect((await config()).entries[0]?.paidSeasons).toEqual([])
    expect(postDuesPaidToLeagueChat).toHaveBeenCalledOnce()
  })
})
