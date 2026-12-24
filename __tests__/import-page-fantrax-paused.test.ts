/** /import asks whether Fantrax is refusing us and hands the answer to the screen. */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ lock: vi.fn(), session: vi.fn() }))
vi.mock('next-auth', () => ({ getServerSession: h.session }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/components/core-app/screens/ImportV4', () => ({ ImportV4: () => null }))
vi.mock('@/lib/prisma', () => ({
  prisma: { automationLock: { findUnique: h.lock }, leagueAuth: { findUnique: vi.fn(async () => null) } },
}))

import ImportPage from '@/app/import/page'

const paused = async () =>
  ((await ImportPage({ searchParams: Promise.resolve({ provider: 'fantrax' }) })) as { props: { fantraxPaused: boolean } }).props.fantraxPaused

beforeEach(() => h.session.mockResolvedValue({ user: { id: 'u1' } }))

describe('/import and a refusing Fantrax', () => {
  it('passes on a refusal that still stands, and nothing otherwise', async () => {
    h.lock.mockResolvedValue({ expiresAt: new Date(Date.now() + 60_000) })
    expect(await paused()).toBe(true)
    h.lock.mockResolvedValue(null)
    expect(await paused()).toBe(false)
    h.lock.mockRejectedValue(new Error('down'))
    expect(await paused()).toBe(false)
  })
})
