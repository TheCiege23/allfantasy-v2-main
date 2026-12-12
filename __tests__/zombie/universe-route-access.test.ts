// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

const hm = vi.hoisted(() => ({
  getServerSession: vi.fn(),
  access: vi.fn(),
  universeFindUnique: vi.fn(),
}))

vi.mock('next-auth', () => ({ getServerSession: hm.getServerSession }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/prisma', () => ({ prisma: { zombieUniverse: { findUnique: hm.universeFindUnique } } }))
vi.mock('@/lib/zombie/setupEngine', () => ({ createZombieUniverse: vi.fn() }))
vi.mock('@/lib/zombie/zombieUniverseAccess', () => ({ resolveZombieUniverseAccess: hm.access }))

const STAT = { userId: 'u-w', displayName: 'Brain Trust', isWhisperer: true, currentStatus: 'whisperer', killedByUserId: null }

async function get() {
  const { GET } = await import('@/app/api/zombie/universe/route')
  const res = await GET(new Request('http://localhost/api/zombie/universe?universeId=uni-1'))
  const text = await res.text()
  return { status: res.status, text }
}

describe('GET /api/zombie/universe', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    hm.getServerSession.mockResolvedValue({ user: { id: 'viewer' } })
    hm.universeFindUnique.mockResolvedValue({ id: 'uni-1', name: 'Outbreak', levels: [], leagues: [], universeStat: [STAT] })
  })

  it('refuses a signed-in user from outside the universe, before reading it', async () => {
    hm.access.mockResolvedValue({ exists: true, isOwner: false, isMember: false })
    const res = await get()
    expect(res.status).toBe(403)
    expect(res.text).not.toContain('Brain Trust')
    expect(hm.universeFindUnique).not.toHaveBeenCalled()
  })

  it('says not found for a universe that does not exist', async () => {
    hm.access.mockResolvedValue({ exists: false, isOwner: false, isMember: false })
    expect((await get()).status).toBe(404)
  })

  it('gives a member the universe without the stats that name the Whisperer', async () => {
    hm.access.mockResolvedValue({ exists: true, isOwner: false, isMember: true })
    const res = await get()
    expect(res.status).toBe(200)
    const body = JSON.parse(res.text)
    expect(body.universe.name).toBe('Outbreak')
    expect(body.universe.universeStat).toEqual([])
    expect(body.topRanked).toEqual([])
    expect(res.text).not.toContain('isWhisperer')
  })

  it('gives the owner the stats', async () => {
    hm.access.mockResolvedValue({ exists: true, isOwner: true, isMember: true })
    const body = JSON.parse((await get()).text)
    expect(body.topRanked).toEqual([STAT])
  })
})

describe('/api/zombie/status', () => {
  it('has no PATCH: status changes go through the guarded commissioner override', async () => {
    const mod = (await import('@/app/api/zombie/status/route')) as Record<string, unknown>
    expect(mod.PATCH).toBeUndefined()
    expect(typeof mod.GET).toBe('function')
  })
})
