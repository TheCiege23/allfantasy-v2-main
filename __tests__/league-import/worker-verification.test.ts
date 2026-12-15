import { afterEach, describe, expect, it, vi } from 'vitest'

const query = vi.hoisted(() => vi.fn())
vi.mock('@/lib/prisma', () => ({ prisma: { $queryRaw: query } }))
vi.mock('@/lib/auth-guard', () => ({ requireAgeConfirmedUser: async () => ({ ok: true, userId: 'owner' }) }))
vi.mock('@/lib/league-import/backgroundBatch', () => ({
  enqueue: vi.fn(), parseBatch: vi.fn(), readBatch: vi.fn(), workerReady: vi.fn(),
}))

import { GET, PATCH, POST } from '@/app/api/leagues/import/batches/route'

const request = (token: string) => new Request('https://allfantasy.ai/api/leagues/import/batches', {
  method: 'PATCH', headers: { authorization: 'Bearer ' + token },
})

afterEach(() => {
  vi.unstubAllEnvs()
  query.mockReset()
})

describe('import worker verification', () => {
  it('rejects unset and mismatched credentials before reading the database', async () => {
    for (const secret of ['', 'other']) {
      vi.stubEnv('IMPORT_WORKER_SECRET', secret)
      expect((await PATCH(request('test'))).status).toBe(403)
    }
    expect(query).not.toHaveBeenCalled()
  })

  it('reads database time without changing readiness or opening enrollment', async () => {
    vi.stubEnv('IMPORT_WORKER_SECRET', 'test')
    vi.stubEnv('AF_BACKGROUND_IMPORTS', '0')
    const now = new Date()
    query.mockResolvedValue([{ checked_at: now }])
    const req = request('test')
    const res = await PATCH(req)
    expect(await res.json()).toEqual({ mode: 'verify', checkedAt: now.toISOString(), enrollmentEnabled: false })
    expect(res.headers.get('cache-control')).toContain('no-store')
    expect(await (await GET(req)).json()).toEqual({ enabled: false })
    expect((await POST(req)).status).toBe(503)
    expect(query).toHaveBeenCalledTimes(1)
    expect(query.mock.calls[0][0].join(' ')).not.toMatch(/insert|update|delete|truncate/i)
  })
})
