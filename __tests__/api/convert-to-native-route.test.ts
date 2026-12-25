import { beforeEach, describe, expect, it, vi } from 'vitest'

const getServerSession = vi.fn()
const commissionerAccessResponse = vi.fn()
const requireAdmin = vi.fn()
const convert = vi.fn()
const { NativeConversionRefusal } = vi.hoisted(() => ({
  NativeConversionRefusal: class extends Error {
    constructor(message: string, readonly blockers: unknown[] = []) { super(message) }
  },
}))
vi.mock('next-auth', () => ({ getServerSession: (...a: unknown[]) => getServerSession(...a) }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
// The league the narrow "who runs it on its platform" check reads: the caller, by Sleeper's own word. Everyone else's
// answer is covered in __tests__/league/native-switch-access.test.ts.
const hostLeague = { platform: 'sleeper', settings: {}, teams: [{ claimedByUserId: 'u', isCommissioner: true, role: 'commissioner', ownerName: 'U', teamName: 'U' }] }
vi.mock('@/lib/prisma', () => ({ prisma: { marker: 'prisma', league: { findUnique: async () => hostLeague } } }))
const thePrisma = expect.objectContaining({ marker: 'prisma' })
vi.mock('@/lib/adminAuth', () => ({ requireAdmin: () => requireAdmin() }))
vi.mock('@/lib/league/commissionerAccess', () => ({ commissionerAccessResponse: (...a: unknown[]) => commissionerAccessResponse(...a) }))
vi.mock('@/lib/league/convertImportedLeagueInPlace', () => ({ convertImportedLeagueInPlace: (...a: unknown[]) => convert(...a), NativeConversionRefusal }))

import { POST } from '@/app/api/leagues/[leagueId]/convert-to-native/route'

const call = (body: unknown = {}) => POST(new Request('http://localhost/api/leagues/L/convert-to-native', { method: 'POST', body: JSON.stringify(body) }), { params: Promise.resolve({ leagueId: 'L' }) })
const signedInHead = () => {
  getServerSession.mockResolvedValue({ user: { id: 'u' } })
  commissionerAccessResponse.mockResolvedValue(null)
}

describe('POST /api/leagues/[leagueId]/convert-to-native', () => {
  beforeEach(() => { vi.clearAllMocks() })

  it('401s a signed-out caller', async () => {
    getServerSession.mockResolvedValue(null)
    expect((await call()).status).toBe(401)
    expect(convert).not.toHaveBeenCalled()
  })

  it('asks the one commissioner rule for the head commissioner', async () => {
    getServerSession.mockResolvedValue({ user: { id: 'u' } })
    commissionerAccessResponse.mockResolvedValue(new Response('{}', { status: 403 }))
    expect((await call()).status).toBe(403)
    expect(commissionerAccessResponse).toHaveBeenCalledWith('L', 'u', 'head')
    expect(convert).not.toHaveBeenCalled()
  })

  it('lets a head commissioner who is not an AllFantasy admin switch, now the pilot gate is off (step 4b-3)', async () => {
    getServerSession.mockResolvedValue({ user: { id: 'u' } })
    commissionerAccessResponse.mockResolvedValue(null)
    requireAdmin.mockResolvedValue({ ok: false, res: new Response(null, { status: 403 }) })
    convert.mockResolvedValue({ kind: 'converted', conversionId: 'c' })
    expect((await call()).status).toBe(200)
    expect(requireAdmin).not.toHaveBeenCalled()
  })

  it('switches, passing the baseball confirmation through only when it is literally true', async () => {
    signedInHead()
    convert.mockResolvedValue({ kind: 'converted', conversionId: 'c' })
    expect((await call({ acceptWeeklyLineups: 'yes' })).status).toBe(200)
    expect(convert).toHaveBeenLastCalledWith(thePrisma, { leagueId: 'L', userId: 'u', acceptWeeklyLineups: false })
    await call({ acceptWeeklyLineups: true })
    expect(convert).toHaveBeenLastCalledWith(thePrisma, { leagueId: 'L', userId: 'u', acceptWeeklyLineups: true })
  })

  it('409s a refusal with its blockers', async () => {
    signedInHead()
    convert.mockRejectedValue(new NativeConversionRefusal('2 things need fixing', [{ code: 'duplicate_copies' }]))
    const res = await call()
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: '2 things need fixing', blockers: [{ code: 'duplicate_copies' }] })
  })

  it('500s with a plain message, not the internal error', async () => {
    signedInHead()
    convert.mockRejectedValue(new Error('deadlock on 10.0.0.1'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await call()
    expect(res.status).toBe(500)
    expect(JSON.stringify(await res.json())).not.toContain('10.0.0.1')
  })
})
