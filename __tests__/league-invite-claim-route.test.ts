import { beforeEach, describe, expect, it, vi } from 'vitest'

const {
  getServerSessionMock,
  leagueInviteFindFirstMock,
  leagueFindUniqueMock,
  draftSessionFindFirstMock,
  leagueTeamFindFirstMock,
  leagueTeamUpdateMock,
  leagueManagerClaimFindFirstMock,
  leagueManagerClaimCreateMock,
  leagueInviteUpdateManyMock,
  leagueInviteUpdateMock,
  rosterFindManyMock,
  rosterFindFirstMock,
  rosterUpdateMock,
  redraftLeagueMemberUpsertMock,
  assignLeagueSeatMock,
  userProfileFindFirstMock,
  platformIdentityFindManyMock,
  transactionMock,
} = vi.hoisted(() => ({
  getServerSessionMock: vi.fn(),
  leagueInviteFindFirstMock: vi.fn(),
  leagueFindUniqueMock: vi.fn(),
  draftSessionFindFirstMock: vi.fn(),
  leagueTeamFindFirstMock: vi.fn(),
  leagueTeamUpdateMock: vi.fn(),
  leagueManagerClaimFindFirstMock: vi.fn(),
  leagueManagerClaimCreateMock: vi.fn(),
  leagueInviteUpdateManyMock: vi.fn(),
  leagueInviteUpdateMock: vi.fn(),
  rosterFindManyMock: vi.fn(),
  rosterFindFirstMock: vi.fn(),
  rosterUpdateMock: vi.fn(),
  redraftLeagueMemberUpsertMock: vi.fn(),
  assignLeagueSeatMock: vi.fn(),
  userProfileFindFirstMock: vi.fn(),
  platformIdentityFindManyMock: vi.fn(),
  transactionMock: vi.fn(),
}))

vi.mock('@/lib/league/leagueSeats', () => ({ assignLeagueSeat: assignLeagueSeatMock }))
const inviteAdvisory = vi.hoisted(() => vi.fn())
vi.mock('@/lib/league-join/notifyCommissionerOfJoin', () => ({ notifyCommissionerOfInviteRankGap: inviteAdvisory }))

const { assertPaidJoinAllowedMock, linkDuesToRosterMock, findExistingLeagueClaimMock } = vi.hoisted(() => ({
  assertPaidJoinAllowedMock: vi.fn(),
  linkDuesToRosterMock: vi.fn(),
  findExistingLeagueClaimMock: vi.fn(),
}))
vi.mock('@/lib/league-finance/joinGate', () => ({
  assertPaidJoinAllowed: assertPaidJoinAllowedMock,
  linkDuesToRoster: linkDuesToRosterMock,
}))
vi.mock('@/lib/identity/linkedAccounts', () => ({ findExistingLeagueClaim: findExistingLeagueClaimMock }))

vi.mock('next-auth', () => ({
  getServerSession: getServerSessionMock,
}))

vi.mock('@/lib/auth', () => ({
  authOptions: {},
}))

vi.mock('@/lib/prisma', () => ({
  prisma: {
    league: { findUnique: leagueFindUniqueMock },
    leagueInvite: {
      findFirst: leagueInviteFindFirstMock,
      update: leagueInviteUpdateMock,
    },
    leagueTeam: {
      findFirst: leagueTeamFindFirstMock,
      update: leagueTeamUpdateMock,
    },
    leagueManagerClaim: {
      findFirst: leagueManagerClaimFindFirstMock,
      create: leagueManagerClaimCreateMock,
    },
    roster: {
      findMany: rosterFindManyMock,
      findFirst: rosterFindFirstMock,
      update: rosterUpdateMock,
    },
    redraftLeagueMember: {
      upsert: redraftLeagueMemberUpsertMock,
    },
    userProfile: {
      findFirst: userProfileFindFirstMock,
      findMany: vi.fn(async () => []),
    },
    platformIdentity: {
      findMany: platformIdentityFindManyMock,
    },
    yahooConnection: {
      findFirst: vi.fn(),
    },
    mFLConnection: {
      findFirst: vi.fn(),
    },
    fantraxUser: {
      findFirst: vi.fn(),
    },
    $transaction: transactionMock,
  },
}))

describe('POST /api/league/invite/claim', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    leagueFindUniqueMock.mockResolvedValue({ userId: 'owner', settings: { creatorRankLevel: 1 } })
    draftSessionFindFirstMock.mockResolvedValue({ status: 'pre_draft' })
    getServerSessionMock.mockResolvedValue({ user: { id: 'af-user-1' } })
    leagueInviteFindFirstMock.mockResolvedValue({
      id: 'invite-1',
      leagueId: 'league-1',
      useCount: 0,
      maxUses: 50,
      expiresAt: null,
      league: {
        id: 'league-1',
        platform: 'sleeper',
      },
    })
    leagueManagerClaimFindFirstMock.mockResolvedValue(null)
    rosterFindFirstMock.mockResolvedValue(null)
    redraftLeagueMemberUpsertMock.mockResolvedValue({ id: 'member-1' })
    transactionMock.mockImplementation(async (ops: unknown): Promise<unknown> =>
      typeof ops === 'function'
        ? (ops as (tx: unknown) => Promise<unknown>)({
            draftSession: { findFirst: draftSessionFindFirstMock },
            leagueTeam: { update: leagueTeamUpdateMock },
            roster: { update: rosterUpdateMock },
            redraftLeagueMember: { upsert: redraftLeagueMemberUpsertMock },
            leagueManagerClaim: { create: leagueManagerClaimCreateMock },
            leagueInvite: { updateMany: leagueInviteUpdateManyMock, update: leagueInviteUpdateMock },
          })
        : Promise.all(ops as Array<Promise<unknown>>),
    )
    rosterFindManyMock.mockResolvedValue([
      {
        id: 'roster-1',
        platformUserId: 'sleeper-user-1',
        playerData: {
          import: {
            sourceTeamId: 'team-1',
          },
        },
      },
    ])
    platformIdentityFindManyMock.mockResolvedValue([])
    userProfileFindFirstMock.mockResolvedValue({ sleeperUserId: 'sleeper-user-1' })
    leagueTeamUpdateMock.mockResolvedValue({ id: 'team-row-1' })
    rosterUpdateMock.mockResolvedValue({ id: 'roster-1' })
    leagueManagerClaimCreateMock.mockResolvedValue({ id: 'claim-1' })
    leagueInviteUpdateManyMock.mockResolvedValue({ count: 1 })
    leagueInviteUpdateMock.mockResolvedValue({ id: 'invite-1' })
    assertPaidJoinAllowedMock.mockResolvedValue({ ok: true })
    linkDuesToRosterMock.mockResolvedValue(undefined)
    findExistingLeagueClaimMock.mockResolvedValue(null)
  })

  const claim = async (body: Record<string, unknown>) => {
    const { POST } = await import('@/app/api/league/invite/claim/route')
    return POST(
      new Request('http://localhost/api/league/invite/claim', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }) as any,
    )
  }
  const nativeLeague = () =>
    leagueInviteFindFirstMock.mockResolvedValue({
      id: 'invite-1',
      leagueId: 'league-1',
      useCount: 0,
      maxUses: 50,
      expiresAt: null,
      league: { id: 'league-1', platform: 'manual' },
    })
  const openNativeTeam = () =>
    leagueTeamFindFirstMock.mockResolvedValue({
      id: 'team-row-3',
      leagueId: 'league-1',
      externalId: 'roster-3',
      claimedByUserId: null,
      isOrphan: true,
      platformUserId: 'open-slot-league-1-3',
    })
  it('admits an out-of-band manager through an open seat invite and schedules an advisory after the claim', async () => {
    nativeLeague()
    openNativeTeam()
    leagueFindUniqueMock.mockResolvedValue({ userId: 'owner', settings: { creatorRankLevel: 10, league_privacy_visibility: 'public', inviteCode: 'CODE1' } })
    assignLeagueSeatMock.mockResolvedValue({ ok: true, rosterId: 'roster-3', teamNumber: 3, alreadyHeld: false })
    const response = await claim({ token: 'token-1', teamExternalId: 'roster-3' })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ ok: true, leagueId: 'league-1' })
    expect(assignLeagueSeatMock).toHaveBeenCalledOnce()
    expect(inviteAdvisory).toHaveBeenCalledExactlyOnceWith('league-1', 'af-user-1')
    expect(inviteAdvisory.mock.invocationCallOrder[0]).toBeGreaterThan(leagueManagerClaimCreateMock.mock.invocationCallOrder[0]!)
  })

  /*
   * "Disable league invite links" refused a join by code and left this route open: the same code reaches it, and
   * it never read the setting. Either place the setting is stored closes it now.
   */
  describe('a link the commissioner turned off', () => {
    const inviteFor = (league: Record<string, unknown>) =>
      leagueInviteFindFirstMock.mockResolvedValue({
        id: 'invite-1', leagueId: 'league-1', useCount: 0, maxUses: 50, expiresAt: null,
        league: { id: 'league-1', platform: 'manual', ...league },
      })

    it.each([
      ['the settings window switch', { disableInviteLinks: true, settings: {} }],
      ['the privacy setting', { disableInviteLinks: false, settings: { league_allow_invite_link: false } }],
    ])('🛑 %s closes this door too: no seat is taken and nothing is written', async (_label, league) => {
      inviteFor(league)
      openNativeTeam()
      const response = await claim({ token: 'token-1', teamExternalId: 'roster-3' })
      expect(response.status).toBe(403)
      expect(await response.json()).toMatchObject({ code: 'INVITE_DISABLED' })
      expect(assignLeagueSeatMock).not.toHaveBeenCalled()
      expect(transactionMock).not.toHaveBeenCalled()
      expect(leagueManagerClaimCreateMock).not.toHaveBeenCalled()
    })

    it('a manager already in the league is told they have a team, not that the link is off', async () => {
      inviteFor({ disableInviteLinks: true, settings: {} })
      openNativeTeam()
      leagueManagerClaimFindFirstMock.mockResolvedValue({ id: 'claim-0' })
      const response = await claim({ token: 'token-1', teamExternalId: 'roster-3' })
      expect(response.status).toBe(409)
      expect(await response.json()).toMatchObject({ error: 'You already have a team in this league' })
    })

    it('[control] with links on, the same claim takes the seat', async () => {
      inviteFor({ disableInviteLinks: false, settings: { league_allow_invite_link: true } })
      openNativeTeam()
      leagueFindUniqueMock.mockResolvedValue({ userId: 'owner', settings: { creatorRankLevel: 10, league_privacy_visibility: 'public', inviteCode: 'CODE1' } })
      assignLeagueSeatMock.mockResolvedValue({ ok: true, rosterId: 'roster-3', teamNumber: 3, alreadyHeld: false })
      const response = await claim({ token: 'token-1', teamExternalId: 'roster-3' })
      expect(response.status).toBe(200)
      expect(assignLeagueSeatMock).toHaveBeenCalledOnce()
    })
  })

  /**
   * The use limit, against an invite row that behaves as Postgres does: a conditional update is judged on the row
   * as it is now. Both claims read the row first, so each sees a use left; only one may take it.
   */
  describe('the use limit is settled inside the transaction', () => {
    type InviteRow = { useCount: number; isActive: boolean; maxUses: number }
    type InviteWhere = { isActive?: boolean; useCount?: { lt?: number; gte?: number } }
    type InviteData = { useCount?: { increment: number }; isActive?: boolean }
    const inviteRow = (row: InviteRow, platform: string) => {
      leagueInviteFindFirstMock.mockImplementation(async () => ({
        id: 'invite-1', leagueId: 'league-1', expiresAt: null, league: { id: 'league-1', platform }, ...row,
      }))
      const write = (data: InviteData) => {
        if (data.useCount) row.useCount += data.useCount.increment
        if (data.isActive !== undefined) row.isActive = data.isActive
      }
      leagueInviteUpdateManyMock.mockImplementation(async ({ where, data }: { where: InviteWhere; data: InviteData }) => {
        if (where.isActive !== undefined && row.isActive !== where.isActive) return { count: 0 }
        if (where.useCount?.lt !== undefined && !(row.useCount < where.useCount.lt)) return { count: 0 }
        if (where.useCount?.gte !== undefined && !(row.useCount >= where.useCount.gte)) return { count: 0 }
        write(data)
        return { count: 1 }
      })
      // The route's old write, by id alone. Modelled so going back to it fails on the count, not on a missing mock.
      leagueInviteUpdateMock.mockImplementation(async ({ data }: { data: InviteData }) => write(data))
      return row
    }
    const openTeam = (platform: string) =>
      platform === 'manual'
        ? openNativeTeam()
        : leagueTeamFindFirstMock.mockResolvedValue({
            id: 'team-row-1', leagueId: 'league-1', externalId: 'team-1', claimedByUserId: null, isOrphan: false, platformUserId: 'sleeper-user-1',
          })

    it.each([['a league made on AllFantasy', 'manual'], ['an imported league', 'sleeper']])('🛑 two claims of the last use: one seat, one refusal (%s)', async (_label, platform) => {
      const row = inviteRow({ useCount: 4, maxUses: 5, isActive: true }, platform)
      openTeam(platform)
      assignLeagueSeatMock.mockResolvedValue({ ok: true, rosterId: 'roster-3', teamNumber: 3, alreadyHeld: false })
      const teamExternalId = platform === 'manual' ? 'roster-3' : 'team-1'

      const responses = await Promise.all([claim({ token: 't', teamExternalId }), claim({ token: 't', teamExternalId })])

      expect(responses.map((r) => r.status).sort()).toEqual([200, 410])
      expect(row).toEqual({ useCount: 5, maxUses: 5, isActive: false })
      // The refused claim left by throwing, which is what undoes the seat it had already written.
      const settled = await Promise.allSettled(transactionMock.mock.results.map((r) => r.value))
      expect(settled.map((s) => s.status).sort()).toEqual(['fulfilled', 'rejected'])
      expect(inviteAdvisory).toHaveBeenCalledOnce()
    })

    it('an invite revoked while it is being claimed is refused and stays revoked', async () => {
      const row = inviteRow({ useCount: 0, maxUses: 5, isActive: true }, 'manual')
      openNativeTeam()
      assignLeagueSeatMock.mockImplementation(async () => {
        row.isActive = false
        return { ok: true, rosterId: 'roster-3', teamNumber: 3, alreadyHeld: false }
      })
      const res = await claim({ token: 't', teamExternalId: 'roster-3' })
      expect(res.status).toBe(410)
      expect(row).toEqual({ useCount: 0, maxUses: 5, isActive: false })
    })

    it('[control] a use with more left counts one and keeps the invite open', async () => {
      const row = inviteRow({ useCount: 1, maxUses: 5, isActive: true }, 'manual')
      openNativeTeam()
      assignLeagueSeatMock.mockResolvedValue({ ok: true, rosterId: 'roster-3', teamNumber: 3, alreadyHeld: false })
      expect((await claim({ token: 't', teamExternalId: 'roster-3' })).status).toBe(200)
      expect(row).toEqual({ useCount: 2, maxUses: 5, isActive: true })
    })
  })

  const unpaid = { ok: false, code: 'PAYMENT_REQUIRED', message: 'This league requires a paid entry before joining.' }

  /**
   * 🛑 THE BYPASS (census 2026-10-01). Canonical create and the commissioner invite route store the
   * league's PUBLIC join code as a `LeagueInvite.token`, so anyone holding `/join?code=` can present
   * it here. POST /api/leagues/join refuses an unpaid player in a paid league; this route did not
   * check dues at all, on either branch.
   */
  it('🛑 refuses a native seat in a paid league until dues are paid — and writes nothing', async () => {
    nativeLeague()
    openNativeTeam()
    assertPaidJoinAllowedMock.mockResolvedValue(unpaid)
    const res = await claim({ token: 'PUBLICCODE', teamExternalId: 'roster-3' })
    expect(res.status).toBe(402)
    await expect(res.json()).resolves.toMatchObject({ code: 'PAYMENT_REQUIRED' })
    expect(assertPaidJoinAllowedMock).toHaveBeenCalledWith(expect.objectContaining({ leagueId: 'league-1', userId: 'af-user-1' }))
    expect(assignLeagueSeatMock).not.toHaveBeenCalled()
    expect(leagueManagerClaimCreateMock).not.toHaveBeenCalled()
    expect(inviteAdvisory).not.toHaveBeenCalled()
  })

  it('🛑 refuses an imported seat in a paid league until dues are paid — and writes nothing', async () => {
    leagueTeamFindFirstMock.mockResolvedValue({
      id: 'team-row-1',
      leagueId: 'league-1',
      externalId: 'team-1',
      claimedByUserId: null,
      isOrphan: false,
      platformUserId: 'sleeper-user-1',
    })
    assertPaidJoinAllowedMock.mockResolvedValue(unpaid)
    const res = await claim({ token: 'invite-token', teamExternalId: 'team-1' })
    expect(res.status).toBe(402)
    expect(leagueTeamUpdateMock).not.toHaveBeenCalled()
    expect(rosterUpdateMock).not.toHaveBeenCalled()
    expect(transactionMock).not.toHaveBeenCalled()
  })

  it('links the paid dues row to the seat it bought', async () => {
    nativeLeague()
    openNativeTeam()
    assignLeagueSeatMock.mockResolvedValue({ ok: true, rosterId: 'roster-3', teamNumber: 3, alreadyHeld: false })
    const res = await claim({ token: 'invite-token', teamExternalId: 'roster-3' })
    expect(res.status).toBe(200)
    expect(linkDuesToRosterMock).toHaveBeenCalledWith(expect.objectContaining({ leagueId: 'league-1', userId: 'af-user-1', rosterId: 'roster-3' }))
  })

  it('🛑 refuses a person whose OTHER account already holds a team here, as the join route does', async () => {
    nativeLeague()
    openNativeTeam()
    findExistingLeagueClaimMock.mockResolvedValue({ viaOtherAccount: true })
    const res = await claim({ token: 'invite-token', teamExternalId: 'roster-3' })
    expect(res.status).toBe(409)
    await expect(res.json()).resolves.toMatchObject({ code: 'DUPLICATE_LEAGUE_CLAIM' })
    expect(transactionMock).not.toHaveBeenCalled()
  })

  it('allows claiming the matched imported placeholder and rebinds the roster', async () => {
    leagueTeamFindFirstMock.mockResolvedValue({
      id: 'team-row-1',
      leagueId: 'league-1',
      externalId: 'team-1',
      claimedByUserId: null,
      isOrphan: false,
      platformUserId: 'sleeper-user-1',
    })

    const { POST } = await import('@/app/api/league/invite/claim/route')
    const req = new Request('http://localhost/api/league/invite/claim', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: 'invite-token', teamExternalId: 'team-1' }),
    })

    const res = await POST(req as any)
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toEqual({ ok: true, leagueId: 'league-1' })
    expect(rosterUpdateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'roster-1' },
        data: expect.objectContaining({ platformUserId: 'af-user-1' }),
      })
    )
    expect(leagueManagerClaimCreateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ platformUserId: 'sleeper-user-1' }),
      })
    )
  })

  it('rejects claiming a different imported manager slot', async () => {
    userProfileFindFirstMock.mockResolvedValue({ sleeperUserId: 'sleeper-user-2' })
    leagueTeamFindFirstMock.mockResolvedValue({
      id: 'team-row-2',
      leagueId: 'league-1',
      externalId: 'team-2',
      claimedByUserId: null,
      isOrphan: false,
      platformUserId: 'sleeper-user-1',
    })

    const { POST } = await import('@/app/api/league/invite/claim/route')
    const req = new Request('http://localhost/api/league/invite/claim', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: 'invite-token', teamExternalId: 'team-2' }),
    })

    const res = await POST(req as any)
    expect(res.status).toBe(403)
    await expect(res.json()).resolves.toEqual({
      error: 'This imported team belongs to a different linked manager account.',
    })
    expect(transactionMock).not.toHaveBeenCalled()
  })

  /**
   * A league created on AllFantasy keys each team by its roster id. The import match below never
   * found it, so the claim set only the team's `claimedByUserId` and left the roster owned by its
   * `open-slot-` placeholder: the manager could see the draft and never pick.
   */
  it.each([
    ['pre_draft', true],
    ['in_progress', false],
    ['completed', false],
  ])('hands the claimant a native seat and reports pre-draft progress (%s)', async (draftStatus, preDraft) => {
    draftSessionFindFirstMock.mockResolvedValue({ status: draftStatus })
    leagueInviteFindFirstMock.mockResolvedValue({
      id: 'invite-1',
      leagueId: 'league-1',
      useCount: 0,
      maxUses: 50,
      expiresAt: null,
      league: { id: 'league-1', platform: 'manual' },
    })
    leagueTeamFindFirstMock.mockResolvedValue({
      id: 'team-row-3',
      leagueId: 'league-1',
      externalId: 'roster-3',
      claimedByUserId: null,
      isOrphan: true,
      platformUserId: 'open-slot-league-1-3',
    })
    assignLeagueSeatMock.mockResolvedValue({ ok: true, rosterId: 'roster-3', teamNumber: 3, alreadyHeld: false })

    const { POST } = await import('@/app/api/league/invite/claim/route')
    const req = new Request('http://localhost/api/league/invite/claim', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: 'invite-token', teamExternalId: 'roster-3' }),
    })

    const res = await POST(req as any)
    expect(res.status).toBe(200)
    expect(assignLeagueSeatMock).toHaveBeenCalledWith(expect.anything(), {
      leagueId: 'league-1',
      rosterId: 'roster-3',
      userId: 'af-user-1',
    })
    expect(await res.json()).toMatchObject({ preDraft })
    expect(inviteAdvisory).toHaveBeenCalledExactlyOnceWith('league-1', 'af-user-1')
    // The imported branch's roster lookup by sourceTeamId is not what decides a native claim.
    expect(rosterFindManyMock).not.toHaveBeenCalled()
  })

  it('refuses a second team to someone who already holds one', async () => {
    rosterFindFirstMock.mockResolvedValue({ id: 'roster-1' })
    leagueTeamFindFirstMock.mockResolvedValue({
      id: 'team-row-3',
      leagueId: 'league-1',
      externalId: 'roster-3',
      claimedByUserId: null,
      isOrphan: true,
      platformUserId: 'open-slot-league-1-3',
    })
    const { POST } = await import('@/app/api/league/invite/claim/route')
    const req = new Request('http://localhost/api/league/invite/claim', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: 'invite-token', teamExternalId: 'roster-3' }),
    })
    const res = await POST(req as any)
    expect(res.status).toBe(409)
    expect(transactionMock).not.toHaveBeenCalled()
  })
})