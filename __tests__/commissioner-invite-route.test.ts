import { beforeEach, describe, expect, it, vi } from 'vitest'

const getServerSessionMock = vi.fn()
const assertCommissionerMock = vi.fn()
const isAdminRoleMock = vi.fn()
const isAdminEmailAllowedMock = vi.fn()
const getLeagueRoleMock = vi.fn()

const leagueFindUniqueMock = vi.fn()
const leagueUpdateMock = vi.fn()
const leagueInviteUpsertMock = vi.fn()
const leagueInviteUpdateManyMock = vi.fn()
const redraftLeagueExtendedSettingsFindUniqueMock = vi.fn()

vi.mock('next-auth', () => ({
  getServerSession: getServerSessionMock,
}))

vi.mock('@/lib/auth', () => ({
  authOptions: {},
}))

vi.mock('@/lib/commissioner/permissions', () => ({
  assertCommissioner: assertCommissionerMock,
}))

vi.mock('@/lib/adminAuth', () => ({
  isAdminRole: isAdminRoleMock,
  isAdminEmailAllowed: isAdminEmailAllowedMock,
}))

vi.mock('@/lib/league/permissions', () => ({
  getLeagueRole: getLeagueRoleMock,
}))

const canManageClassExceptionsMock = vi.fn()
const decideClassExceptionMock = vi.fn()
const getClassGateSummaryMock = vi.fn()

vi.mock('@/lib/league-join/classRequests', () => ({
  canManageClassExceptions: canManageClassExceptionsMock,
  decideClassException: decideClassExceptionMock,
  getClassGateSummary: getClassGateSummaryMock,
}))

vi.mock('@/lib/prisma', () => ({
  prisma: {
    league: {
      findUnique: leagueFindUniqueMock,
      update: leagueUpdateMock,
    },
    leagueInvite: {
      upsert: leagueInviteUpsertMock,
      updateMany: leagueInviteUpdateManyMock,
    },
    redraftLeagueExtendedSettings: {
      findUnique: redraftLeagueExtendedSettingsFindUniqueMock,
    },
  },
}))
vi.mock('@/lib/league/commissionerAccess', async () => (await import('./helpers/commissionerAccessMock')).accessFromAssert(() => assertCommissionerMock))

describe('/api/commissioner/leagues/[leagueId]/invite route', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getServerSessionMock.mockResolvedValue({ user: { id: 'u-commissioner', role: 'commissioner', email: 'comm@test.dev' } })
    assertCommissionerMock.mockResolvedValue(undefined)
    isAdminRoleMock.mockReturnValue(false)
    isAdminEmailAllowedMock.mockReturnValue(false)
    getLeagueRoleMock.mockResolvedValue('commissioner')
    redraftLeagueExtendedSettingsFindUniqueMock.mockResolvedValue({ allowMemberInviteRankBypass: false })
  })

  it('refuses the retired shared-code bypass, even for the commissioner', async () => {
    const { POST } = await import('@/app/api/commissioner/leagues/[leagueId]/invite/route')
    const res = await POST(
      new Request('http://localhost/api/commissioner/leagues/league-1/invite', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bypassRankGate: true, regenerate: false }),
      }) as any,
      { params: Promise.resolve({ leagueId: 'league-1' }) }
    )

    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.error).toBe('SHARED_BYPASS_RETIRED')
    expect(leagueInviteUpsertMock).not.toHaveBeenCalled()
    expect(leagueUpdateMock).not.toHaveBeenCalled()
  })

  it('PATCH lets a commissioner approve one named manager', async () => {
    canManageClassExceptionsMock.mockResolvedValueOnce(true)
    decideClassExceptionMock.mockResolvedValueOnce({ ok: true, summary: { range: null, exceptions: [], requests: [] } })

    const { PATCH } = await import('@/app/api/commissioner/leagues/[leagueId]/invite/route')
    const res = await PATCH(
      new Request('http://localhost/api/commissioner/leagues/league-1/invite', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'approve', userId: 'u-outside' }),
      }) as any,
      { params: Promise.resolve({ leagueId: 'league-1' }) }
    )

    expect(res.status).toBe(200)
    expect(decideClassExceptionMock).toHaveBeenCalledWith(
      expect.objectContaining({ leagueId: 'league-1', decidedBy: 'u-commissioner', action: 'approve', userId: 'u-outside' }),
    )
  })

  it('PATCH refuses a member', async () => {
    canManageClassExceptionsMock.mockResolvedValueOnce(false)

    const { PATCH } = await import('@/app/api/commissioner/leagues/[leagueId]/invite/route')
    const res = await PATCH(
      new Request('http://localhost/api/commissioner/leagues/league-1/invite', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'grant', username: 'someone' }),
      }) as any,
      { params: Promise.resolve({ leagueId: 'league-1' }) }
    )

    expect(res.status).toBe(403)
    expect(decideClassExceptionMock).not.toHaveBeenCalled()
  })

  it('PATCH rejects an unknown action', async () => {
    canManageClassExceptionsMock.mockResolvedValueOnce(true)

    const { PATCH } = await import('@/app/api/commissioner/leagues/[leagueId]/invite/route')
    const res = await PATCH(
      new Request('http://localhost/api/commissioner/leagues/league-1/invite', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'open_to_everyone' }),
      }) as any,
      { params: Promise.resolve({ leagueId: 'league-1' }) }
    )

    expect(res.status).toBe(400)
    expect(decideClassExceptionMock).not.toHaveBeenCalled()
  })

  it('normal invite remains bypassRankGate false', async () => {
    leagueFindUniqueMock.mockResolvedValueOnce({ settings: { inviteCode: 'NORMAL01' } })

    leagueUpdateMock.mockResolvedValue({
      id: 'league-1',
      settings: {
        inviteCode: 'NORMAL01',
        inviteLink: 'https://allfantasy.ai/join?code=NORMAL01',
        inviteExpiresAt: '2030-01-01T00:00:00.000Z',
      },
    })

    const { POST } = await import('@/app/api/commissioner/leagues/[leagueId]/invite/route')
    const res = await POST(
      new Request('http://localhost/api/commissioner/leagues/league-1/invite', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ regenerate: false }),
      }) as any,
      { params: Promise.resolve({ leagueId: 'league-1' }) }
    )

    expect(res.status).toBe(200)
    expect(assertCommissionerMock).toHaveBeenCalledWith('league-1', 'u-commissioner')
    expect(leagueInviteUpsertMock).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { token: 'NORMAL01' },
        update: expect.objectContaining({ bypassRankGate: false }),
        create: expect.objectContaining({ bypassRankGate: false }),
      })
    )
    const body = await res.json()
    expect(body.bypassRankGate).toBe(false)
    // The code did not change, so no link is switched off.
    expect(leagueInviteUpdateManyMock).not.toHaveBeenCalled()
  })

  /*
   * Replacing the link gave the league a new code and left the old code's invite row active. Joining by code had
   * already forgotten the old code; POST /api/league/invite/claim, which the same code reaches, still took it.
   */
  describe('replacing the invite link', () => {
    const replace = async (body: Record<string, unknown>) => {
      const { POST } = await import('@/app/api/commissioner/leagues/[leagueId]/invite/route')
      return POST(
        new Request('http://localhost/api/commissioner/leagues/league-1/invite', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }) as any,
        { params: Promise.resolve({ leagueId: 'league-1' }) },
      )
    }
    /** The league row answers with whatever the save wrote, as the database does. */
    const storesWhatIsWritten = () =>
      leagueUpdateMock.mockImplementation(async ({ data }: { data: { settings: Record<string, unknown> } }) => ({ id: 'league-1', settings: data.settings }))

    it('🛑 switches the old link off, and only that one', async () => {
      leagueFindUniqueMock.mockResolvedValueOnce({ settings: { inviteCode: 'OLDCODE1' } })
      storesWhatIsWritten()
      leagueInviteUpdateManyMock.mockResolvedValue({ count: 1 })

      const res = await replace({ regenerate: true })
      expect(res.status).toBe(200)
      const newCode = (await res.json()).inviteCode as string
      expect(newCode).toBeTruthy()
      expect(newCode).not.toBe('OLDCODE1')
      // The new link is the one that is made active.
      expect(leagueInviteUpsertMock).toHaveBeenCalledWith(expect.objectContaining({ where: { token: newCode } }))
      expect(leagueInviteUpdateManyMock).toHaveBeenCalledExactlyOnceWith({
        where: { leagueId: 'league-1', token: 'OLDCODE1', isActive: true },
        data: { isActive: false },
      })
    })

    it('a league that never had a link has nothing to switch off', async () => {
      leagueFindUniqueMock.mockResolvedValueOnce({ settings: {} })
      storesWhatIsWritten()
      expect((await replace({ regenerate: true })).status).toBe(200)
      expect(leagueInviteUpdateManyMock).not.toHaveBeenCalled()
    })

    it('[control] keeping the same link (only its expiry changes) switches nothing off', async () => {
      leagueFindUniqueMock.mockResolvedValueOnce({ settings: { inviteCode: 'KEEPME01' } })
      storesWhatIsWritten()
      const res = await replace({ regenerate: false, expiresInDays: 7 })
      expect(res.status).toBe(200)
      expect((await res.json()).inviteCode).toBe('KEEPME01')
      expect(leagueInviteUpdateManyMock).not.toHaveBeenCalled()
    })
  })
})
