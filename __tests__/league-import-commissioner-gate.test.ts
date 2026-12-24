import { beforeEach, describe, expect, it, vi } from 'vitest'

const {
  yahooFetchMock,
  snapshotMock,
  espnFetchMock,
  mflUserLeaguesFetchMock,
  getDecryptedAuthMock,
} = vi.hoisted(() => ({
  yahooFetchMock: vi.fn(),
  snapshotMock: vi.fn(),
  espnFetchMock: vi.fn(),
  mflUserLeaguesFetchMock: vi.fn(),
  getDecryptedAuthMock: vi.fn(),
}))

vi.mock('@/lib/prisma', () => ({
  prisma: {
    userProfile: {
      findFirst: vi.fn(),
    },
  },
}))

vi.mock('@/lib/league-sync-core', () => ({
  getDecryptedAuth: getDecryptedAuthMock,
}))

class YahooImportLeagueNotFoundErrorMock extends Error {}
class YahooApiResponseErrorMock extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}
class EspnImportLeagueNotFoundErrorMock extends Error {}
class MflImportLeagueNotFoundErrorMock extends Error {}

vi.mock('@/lib/league-import/yahoo/YahooLeagueFetchService', () => ({
  fetchYahooLeagueForImport: yahooFetchMock,
  YahooImportLeagueNotFoundError: YahooImportLeagueNotFoundErrorMock,
  YahooApiResponseError: YahooApiResponseErrorMock,
}))

vi.mock('@/lib/league-import/yahoo/snapshot/yahooSnapshotStore', () => ({ loadYahooSnapshot: snapshotMock }))

vi.mock('@/lib/league-import/espn/EspnLeagueFetchService', () => ({
  fetchEspnLeagueForImport: espnFetchMock,
  EspnImportLeagueNotFoundError: EspnImportLeagueNotFoundErrorMock,
}))

vi.mock('@/lib/league-import/mfl/MflLeagueFetchService', () => ({
  fetchMflUserLeagues: mflUserLeaguesFetchMock,
  parseMflSourceInput: (input: string) => {
    const match = input.match(/^(\d{4}):(\d+)$/)
    return match ? { season: Number(match[1]), leagueId: match[2] } : { season: new Date().getFullYear(), leagueId: input }
  },
  MflImportLeagueNotFoundError: MflImportLeagueNotFoundErrorMock,
}))

describe('assertImportCommissioner', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('allows Yahoo import when the linked viewer team is commissioner-flagged', async () => {
    yahooFetchMock.mockResolvedValue({
      viewerTeamKey: '401.l.1.t.4',
      commissionerTeamKeys: ['401.l.1.t.4'],
      teams: [
        {
          teamKey: '401.l.1.t.4',
          managerGuid: 'guid-1',
          managerId: 'guid-1',
        },
      ],
    })

    const { assertImportCommissioner } = await import('@/lib/league-import/commissionerGate')
    await expect(
      assertImportCommissioner({
        appUserId: 'u1',
        provider: 'yahoo',
        sourceLeagueId: '401.l.1',
      })
    ).resolves.toEqual({
      ok: true,
      sourceManagerId: 'guid-1',
      verification: 'api',
      // Phase 0 (b2) — the viewer is in Yahoo's own commissioner list, so this is now
      // API-verified rather than falling through to an undetermined/attestation-requiring result.
      isCommissioner: true,
    })
  })

  it('allows Yahoo import when the viewer is a league member', async () => {
    yahooFetchMock.mockResolvedValue({
      viewerTeamKey: '401.l.1.t.7',
      commissionerTeamKeys: ['401.l.1.t.4'],
      teams: [
        {
          teamKey: '401.l.1.t.7',
          managerGuid: 'guid-7',
          managerId: 'guid-7',
        },
      ],
    })

    const { assertImportCommissioner } = await import('@/lib/league-import/commissionerGate')
    const result = await assertImportCommissioner({
      appUserId: 'u1',
      provider: 'yahoo',
      sourceLeagueId: '401.l.1',
    })

    expect(result.ok).toBe(true)
    expect(result.sourceManagerId).toBe('guid-7')
    expect(result.verification).toBe('api')
  })

  it('🛑 answers with the viewer’s TEAM key when Yahoo hides their guid, never the placeholder ten managers share', async () => {
    // Production, 2026-12-23: every guid in the league was "--hidden--", and so was this id. The
    // bootstrap claims a team by comparing this id with each roster's manager id, so the importer
    // was handed all ten teams. The fetch service now stores no guid for a hidden manager.
    yahooFetchMock.mockResolvedValue({
      viewerTeamKey: '470.l.1361311.t.4',
      commissionerTeamKeys: [],
      teams: [
        { teamKey: '470.l.1361311.t.1', managerGuid: null, managerId: '1' },
        { teamKey: '470.l.1361311.t.4', managerGuid: null, managerId: '4' },
      ],
    })

    const { assertImportCommissioner } = await import('@/lib/league-import/commissionerGate')
    const result = await assertImportCommissioner({ appUserId: 'u1', provider: 'yahoo', sourceLeagueId: '470.l.1361311' })

    expect(result.ok).toBe(true)
    expect(result.sourceManagerId).toBe('470.l.1361311.t.4')
    // Never Yahoo's league-local manager number either: "4" is somebody in every league.
    expect(result.sourceManagerId).not.toBe('4')
  })

  it('treats a hidden guid that reaches the gate as no guid', async () => {
    yahooFetchMock.mockResolvedValue({
      viewerTeamKey: '470.l.1361311.t.4',
      commissionerTeamKeys: [],
      teams: [{ teamKey: '470.l.1361311.t.4', managerGuid: '--hidden--', managerId: '4' }],
    })

    const { assertImportCommissioner } = await import('@/lib/league-import/commissionerGate')
    const result = await assertImportCommissioner({ appUserId: 'u1', provider: 'yahoo', sourceLeagueId: '470.l.1361311' })

    expect(result.sourceManagerId).toBe('470.l.1361311.t.4')
  })

  it('answers in the same key space the imported rosters use, hidden guid or real', async () => {
    const { yahooManagerKey } = await import('@/lib/league-import/yahoo/yahooManagerIdentity')
    const { assertImportCommissioner } = await import('@/lib/league-import/commissionerGate')
    for (const managerGuid of [null, '--hidden--', 'REALGUID']) {
      const team = { teamKey: '470.l.1361311.t.4', managerGuid, managerId: '4' }
      yahooFetchMock.mockResolvedValue({ viewerTeamKey: team.teamKey, commissionerTeamKeys: [], teams: [team] })

      const result = await assertImportCommissioner({ appUserId: 'u1', provider: 'yahoo', sourceLeagueId: '470.l.1361311' })

      // `YahooAdapter` writes `yahooManagerKey(team)` as the roster's manager id.
      expect(result.sourceManagerId).toBe(yahooManagerKey(team))
    }
  })

  it('🛑 refuses a Yahoo league in which Yahoo names no team as the caller’s', async () => {
    // A public Yahoo league is readable by any signed-in Yahoo account, so reading it proves nothing.
    yahooFetchMock.mockResolvedValue({
      viewerTeamKey: null,
      commissionerTeamKeys: ['470.l.1361311.t.1'],
      teams: [
        { teamKey: '470.l.1361311.t.1', managerGuid: null, managerId: '1' },
        { teamKey: '470.l.1361311.t.2', managerGuid: null, managerId: '2' },
      ],
    })

    const { assertImportCommissioner } = await import('@/lib/league-import/commissionerGate')
    const result = await assertImportCommissioner({ appUserId: 'u1', provider: 'yahoo', sourceLeagueId: '470.l.1361311' })

    expect(result.ok).toBe(false)
    expect(result.sourceManagerId).toBeUndefined()
    expect(result.isCommissioner).toBeUndefined()
    expect(result.reason).toMatch(/couldn't find your team in this Yahoo league/i)
  })

  it('does not make the viewer a commissioner because some other team is', async () => {
    yahooFetchMock.mockResolvedValue({
      viewerTeamKey: '470.l.1361311.t.4',
      commissionerTeamKeys: ['470.l.1361311.t.1'],
      teams: [
        { teamKey: '470.l.1361311.t.1', managerGuid: null, managerId: '1' },
        { teamKey: '470.l.1361311.t.4', managerGuid: null, managerId: '4' },
      ],
    })

    const { assertImportCommissioner } = await import('@/lib/league-import/commissionerGate')
    const result = await assertImportCommissioner({ appUserId: 'u1', provider: 'yahoo', sourceLeagueId: '470.l.1361311' })

    expect(result.isCommissioner).not.toBe(true)
  })

  it('allows ESPN import when the viewer team belongs to a commissioner member', async () => {
    espnFetchMock.mockResolvedValue({
      viewerTeamId: '3',
      commissionerTeamIds: ['3'],
      teams: [
        {
          teamId: '3',
          managerId: 'espn-member-3',
        },
      ],
    })

    const { assertImportCommissioner } = await import('@/lib/league-import/commissionerGate')
    await expect(
      assertImportCommissioner({
        appUserId: 'u1',
        provider: 'espn',
        sourceLeagueId: '12345',
      })
    ).resolves.toEqual({
      ok: true,
      sourceManagerId: 'espn-member-3',
      verification: 'api',
      // Phase 0 (b1) — the viewer is in ESPN's own commissioner list, so this is now
      // API-verified rather than falling through to an undetermined/attestation-requiring result.
      isCommissioner: true,
    })
  })

  /**
   * 🛑 THE MESSAGE A PUBLIC ESPN LEAGUE PRODUCES, AND THE ONE MOST LIKELY TO REACH A PHONE.
   *
   * `loadEspnLeagueRaw` reads a public league fine with no cookies stored, so nothing visibly
   * fails — and then `viewerTeamId`, resolved from the SWID cookie, is null and the import stops
   * here. Connecting ESPN needs the extension or a cookie pasted out of devtools, and neither
   * runs on a mobile browser, so a message that does not name the device leaves a phone user
   * retrying the same failure with no way to learn why.
   *
   * ⚠ ASSERTED ON THE RETURNED REASON, NOT ON SOURCE TEXT. The module's own comments say
   * "desktop" too, so a grep over the file would pass on the explanation while the user-facing
   * string had lost it. A check that cannot tell those apart is not a check.
   */
  it('tells a member-unproven ESPN import that connecting needs a desktop, not just "link your account"', async () => {
    espnFetchMock.mockResolvedValue({
      // Read fine — this is the public-league shape. Membership is what is missing, not access.
      viewerTeamId: null,
      commissionerTeamIds: [],
      teams: [{ teamId: '3', managerId: 'espn-member-3' }],
    })

    const { assertImportCommissioner } = await import('@/lib/league-import/commissionerGate')
    const result = await assertImportCommissioner({
      appUserId: 'u1',
      provider: 'espn',
      sourceLeagueId: '12345',
    })

    expect(result.ok).toBe(false)
    const reason = result.reason ?? ''
    expect(reason).toMatch(/desktop/i)
    // It must still say WHERE to go, not only what device.
    expect(reason).toMatch(/Settings/i)
    /*
     * And it must not imply the desktop trip is skippable. Ownership verification needs that
     * cookie; saying otherwise sends someone to find a league id for an import that cannot
     * complete — the same failure one step later.
     */
    expect(reason).not.toMatch(/no connection needed|without connecting|from any device first/i)
  })

  /*
   * Saved cookies that match no team are a wrong-account problem, not a missing connection. Telling
   * a connected user to "connect your ESPN account" contradicts the "ESPN connected" badge.
   */
  it('tells a connected user that their ESPN account has no team in this league', async () => {
    espnFetchMock.mockResolvedValue({
      viewerTeamId: null,
      viewerEspnConnected: true,
      commissionerTeamIds: [],
      teams: [{ teamId: '3', managerId: 'espn-member-3' }],
    })

    const { assertImportCommissioner } = await import('@/lib/league-import/commissionerGate')
    const result = await assertImportCommissioner({
      appUserId: 'u1',
      provider: 'espn',
      sourceLeagueId: '12345',
    })

    expect(result.ok).toBe(false)
    expect(result.leagueReadable).toBe(true)
    expect(result.reason).toMatch(/no team in this league/i)
    expect(result.reason).toMatch(/desktop/i)
    expect(result.reason).not.toMatch(/needs your ESPN account connected/i)
  })

  /*
   * Owner decision "A1", 2026-09-12. `leagueReadable` lets the unified preview route SHOW a public
   * ESPN league to someone who has not connected ESPN. That is safe only while the flag never rides
   * beside `ok: true` — so these pin it through the commissioner and attestation branches too, which
   * are exactly where a later refactor could spread `base` into a success.
   */
  it('marks a readable-but-unproven ESPN league leagueReadable and still refuses it, even with requireCommissioner and an attestation', async () => {
    espnFetchMock.mockResolvedValue({
      viewerTeamId: null,
      commissionerTeamIds: [],
      teams: [{ teamId: '3', managerId: 'espn-member-3' }],
    })
    const { assertImportCommissioner } = await import('@/lib/league-import/commissionerGate')

    const variants = [
      {},
      { requireCommissioner: true },
      { requireCommissioner: true, attestation: { accepted: true, statement: 'I run this league.' } },
    ]
    for (const extra of variants) {
      const result = await assertImportCommissioner({
        appUserId: 'u1',
        provider: 'espn',
        sourceLeagueId: '12345',
        ...extra,
      })
      expect(result.ok).toBe(false)
      expect(result.leagueReadable).toBe(true)
      expect(result.verification).toBeUndefined()
      expect(result.sourceManagerId).toBeUndefined()
    }
  })

  it('does not mark an ESPN league leagueReadable when it could not be read, or once membership is proven', async () => {
    const { assertImportCommissioner } = await import('@/lib/league-import/commissionerGate')
    const args = { appUserId: 'u1', provider: 'espn' as const, sourceLeagueId: '12345' }

    espnFetchMock.mockRejectedValueOnce(new EspnImportLeagueNotFoundErrorMock('ESPN league not found.'))
    const missing = await assertImportCommissioner(args)
    expect(missing.ok).toBe(false)
    expect(missing.notFound).toBe(true)
    expect(missing.leagueReadable).toBeUndefined()

    // A private league without cookies throws from the fetch — it was never read.
    espnFetchMock.mockRejectedValueOnce(new Error('ESPN returned 401 for this league.'))
    const privateLeague = await assertImportCommissioner(args)
    expect(privateLeague.ok).toBe(false)
    expect(privateLeague.leagueReadable).toBeUndefined()

    espnFetchMock.mockResolvedValueOnce({
      viewerTeamId: '3',
      commissionerTeamIds: [],
      teams: [{ teamId: '3', managerId: 'espn-member-3' }],
    })
    const member = await assertImportCommissioner(args)
    expect(member.ok).toBe(true)
    expect(member.leagueReadable).toBeUndefined()
  })

  it('requires explicit attestation for a full-league ESPN commit — real membership alone is not enough (Import Security Closure phase)', async () => {
    espnFetchMock.mockResolvedValue({
      viewerTeamId: '3',
      commissionerTeamIds: [],
      teams: [{ teamId: '3', managerId: 'espn-member-3' }],
    })
    const { assertImportCommissioner } = await import('@/lib/league-import/commissionerGate')
    const result = await assertImportCommissioner({
      appUserId: 'u1',
      provider: 'espn',
      sourceLeagueId: '12345',
      requireCommissioner: true,
    })
    /*
     * ⚠ CHANGED DELIBERATELY 2026-08-27 ("a gate asking the wrong question").
     * This asserted that proven ESPN membership was NOT enough and demanded an
     * attestation. It blocked the ordinary case — most people are not
     * commissioner of most leagues they play in — and asked them to confirm a
     * claim they could not truthfully make. `checkEspn` only succeeds when the
     * caller's linked account holds a team in THIS league, which is the same
     * strength Sleeper proves and is let through as `member`.
     */
    expect(result.ok).toBe(true)
    expect(result.verification).toBe('member')
    expect(result.requiresAttestation).toBeFalsy()
  })

  it('records an ESPN commit as member even when an attestation is supplied', async () => {
    espnFetchMock.mockResolvedValue({
      viewerTeamId: '3',
      commissionerTeamIds: [],
      teams: [{ teamId: '3', managerId: 'espn-member-3' }],
    })
    const { assertImportCommissioner } = await import('@/lib/league-import/commissionerGate')
    const result = await assertImportCommissioner({
      appUserId: 'u1',
      provider: 'espn',
      sourceLeagueId: '12345',
      requireCommissioner: true,
      attestation: { accepted: true },
    })
    /*
     * ⚠ `member`, NOT `attestation`. The audit trail records what was PROVEN —
     * membership — rather than a commissioner claim that played no part in the
     * decision. Was 'attestation' while ESPN still required one.
     */
    expect(result.ok).toBe(true)
    expect(result.verification).toBe('member')
  })

  describe('a full-league Yahoo commit by someone who is not on Yahoo’s commissioner list', () => {
    const commit = async (over: Record<string, unknown> = {}) => {
      const { assertImportCommissioner } = await import('@/lib/league-import/commissionerGate')
      return assertImportCommissioner({ appUserId: 'u1', provider: 'yahoo', sourceLeagueId: '470.l.424242', requireCommissioner: true, ...over })
    }
    const member = {
      viewerTeamKey: '470.l.424242.t.7',
      commissionerTeamKeys: ['470.l.424242.t.1'],
      teams: [{ teamKey: '470.l.424242.t.7', managerGuid: '--hidden--', managerId: '7' }],
    }

    it('needs no confirmation: Yahoo named a team in the league as theirs', async () => {
      // Changed on purpose 2026-12-24 (owner's decision), to match ESPN. This asserted the opposite.
      yahooFetchMock.mockResolvedValue(member)
      const result = await commit()
      expect(result).toMatchObject({ ok: true, verification: 'member', sourceManagerId: '470.l.424242.t.7' })
      expect(result.requiresAttestation).toBeFalsy()
      expect(result.isCommissioner).not.toBe(true)
    })

    it('records what was proven, not a commissioner claim sent along with it', async () => {
      yahooFetchMock.mockResolvedValue(member)
      expect(await commit({ attestation: { accepted: true } })).toMatchObject({ ok: true, verification: 'member' })
    })

    it('still refuses a confirmation given for another league', async () => {
      yahooFetchMock.mockResolvedValue(member)
      const attestation = { accepted: true, confirmedProvider: 'yahoo', confirmedSourceLeagueId: '470.l.111' }
      expect(await commit({ attestation })).toMatchObject({ ok: false, reason: expect.stringContaining('different league') })
    })

    it('🛑 still refuses someone Yahoo names no team for, whatever they confirm', async () => {
      yahooFetchMock.mockResolvedValue({ ...member, viewerTeamKey: null })
      expect((await commit({ attestation: { accepted: true } })).ok).toBe(false)
    })

    it('🛑 still asks for one when the league was PASTED, which proves nobody’s membership', async () => {
      snapshotMock.mockResolvedValue({ leagueId: '424242' })
      const pasted = { sourceLeagueId: 'yahoo-snapshot:424242' }
      expect(await commit(pasted)).toMatchObject({ ok: false, requiresAttestation: true })
      expect(await commit({ ...pasted, attestation: { accepted: true } })).toMatchObject({ ok: true, verification: 'attestation' })
    })
  })

  it('allows fantrax imports for authenticated users when NOT a full-league commit (open-read provider, membership/legacy path)', async () => {
    const { assertImportCommissioner } = await import('@/lib/league-import/commissionerGate')
    const result = await assertImportCommissioner({
      appUserId: 'u1',
      provider: 'fantrax',
      sourceLeagueId: 'fantrax-1',
    })

    expect(result).toEqual({ ok: true, verification: 'api' })
  })

  it('Phase 0 (b3/b4) — requires explicit attestation for a full-league fantrax commit; real membership alone is not proven for open-read providers, closing the "any authenticated user" hole', async () => {
    const { assertImportCommissioner } = await import('@/lib/league-import/commissionerGate')
    const result = await assertImportCommissioner({
      appUserId: 'u1',
      provider: 'fantrax',
      sourceLeagueId: 'fantrax-1',
      requireCommissioner: true,
    })

    expect(result.ok).toBe(false)
    expect(result.requiresAttestation).toBe(true)
  })

  it('Phase 0 (b3/b4) — allows a full-league fantrax commit once the user explicitly attests', async () => {
    const { assertImportCommissioner } = await import('@/lib/league-import/commissionerGate')
    const result = await assertImportCommissioner({
      appUserId: 'u1',
      provider: 'fantrax',
      sourceLeagueId: 'fantrax-1',
      requireCommissioner: true,
      attestation: { accepted: true },
    })

    expect(result.ok).toBe(true)
    expect(result.verification).toBe('attestation')
  })

  it('reports notFound (maps to HTTP 404) when the Yahoo league does not exist (Yahoo certification phase — shared hardening)', async () => {
    yahooFetchMock.mockRejectedValue(new YahooImportLeagueNotFoundErrorMock('Yahoo league not found.'))
    const { assertImportCommissioner } = await import('@/lib/league-import/commissionerGate')
    const result = await assertImportCommissioner({ appUserId: 'u1', provider: 'yahoo', sourceLeagueId: 'missing' })
    expect(result.ok).toBe(false)
    expect(result.notFound).toBe(true)
  })

  it('reports notFound (maps to HTTP 404) when the ESPN league does not exist (Yahoo certification phase — shared hardening)', async () => {
    espnFetchMock.mockRejectedValue(new EspnImportLeagueNotFoundErrorMock('ESPN league not found.'))
    const { assertImportCommissioner } = await import('@/lib/league-import/commissionerGate')
    const result = await assertImportCommissioner({ appUserId: 'u1', provider: 'espn', sourceLeagueId: 'missing' })
    expect(result.ok).toBe(false)
    expect(result.notFound).toBe(true)
  })

  it('does not set notFound for a non-not-found Yahoo failure (e.g. expired/revoked token)', async () => {
    yahooFetchMock.mockRejectedValue(new Error('Yahoo refresh token unavailable; please reconnect your Yahoo account'))
    const { assertImportCommissioner } = await import('@/lib/league-import/commissionerGate')
    const result = await assertImportCommissioner({ appUserId: 'u1', provider: 'yahoo', sourceLeagueId: '401.l.1' })
    expect(result.ok).toBe(false)
    expect(result.notFound).toBeFalsy()
  })

  /*
   * The exact body Yahoo returned in production on 2026-09-13 for a pasted league URL. The gate used
   * to hand it to every import route as `reason`, and the routes return `reason` to the client.
   */
  const YAHOO_403_BODY =
    '{"error":{"xml:lang":"en-us","yahoo:uri":"\\/fantasy\\/v2\\/league\\/nfl.l.1361311?format=json",' +
    '"description":"This application is not authorized to perform this action.","detail":""}}'

  it('maps a Yahoo 403 to the plain-language sentence and never passes Yahoo\'s body through as the reason', async () => {
    yahooFetchMock.mockRejectedValue(new YahooApiResponseErrorMock(403, YAHOO_403_BODY))
    const { assertImportCommissioner } = await import('@/lib/league-import/commissionerGate')
    const { describeYahooRejection } = await import('@/lib/league-import/yahoo/yahooRejection')
    const result = await assertImportCommissioner({ appUserId: 'u1', provider: 'yahoo', sourceLeagueId: 'nfl.l.1361311' })

    expect(result.ok).toBe(false)
    expect(result.reason).toBe(describeYahooRejection(403))
    expect(result.status).toBe(403)
    expect(result.notFound).toBeFalsy()
    for (const leak of ['yahoo:uri', '/fantasy/v2/', '\\/fantasy\\/v2', 'not authorized to perform']) {
      expect(result.reason ?? '').not.toContain(leak)
    }
  })

  it('treats a Yahoo 404 response as not found, with the mapped sentence', async () => {
    yahooFetchMock.mockRejectedValue(new YahooApiResponseErrorMock(404, '{"error":{"description":"League not found"}}'))
    const { assertImportCommissioner } = await import('@/lib/league-import/commissionerGate')
    const { describeYahooRejection } = await import('@/lib/league-import/yahoo/yahooRejection')
    const result = await assertImportCommissioner({ appUserId: 'u1', provider: 'yahoo', sourceLeagueId: 'nfl.l.1' })

    expect(result.ok).toBe(false)
    expect(result.notFound).toBe(true)
    expect(result.reason).toBe(describeYahooRejection(404))
  })
})

describe('assertImportCommissioner — MFL real membership verification (Import Security Closure phase)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('rejects when no MFL API key is linked', async () => {
    getDecryptedAuthMock.mockResolvedValue(null)
    const { assertImportCommissioner } = await import('@/lib/league-import/commissionerGate')
    const result = await assertImportCommissioner({ appUserId: 'u1', provider: 'mfl', sourceLeagueId: '2026:12345' })
    expect(result.ok).toBe(false)
    expect(result.reason).toMatch(/Save your MFL API key/)
  })

  it('rejects an unrelated user whose API key has no franchise in the target league — closes the "any key can import any league" gap', async () => {
    getDecryptedAuthMock.mockResolvedValue({ apiKey: 'real-key' })
    mflUserLeaguesFetchMock.mockResolvedValue([{ leagueId: '99999', franchiseId: '0001' }])
    const { assertImportCommissioner } = await import('@/lib/league-import/commissionerGate')
    const result = await assertImportCommissioner({ appUserId: 'u1', provider: 'mfl', sourceLeagueId: '2026:12345' })
    expect(result.ok).toBe(false)
    expect(result.reason).toMatch(/not a member/)
  })

  it('allows preview/membership-only access for a real member, with isCommissioner left undefined (MFL cannot determine it)', async () => {
    getDecryptedAuthMock.mockResolvedValue({ apiKey: 'real-key' })
    mflUserLeaguesFetchMock.mockResolvedValue([{ leagueId: '12345', franchiseId: '0002' }])
    const { assertImportCommissioner } = await import('@/lib/league-import/commissionerGate')
    const result = await assertImportCommissioner({ appUserId: 'u1', provider: 'mfl', sourceLeagueId: '2026:12345' })
    expect(result).toEqual({ ok: true, sourceManagerId: '0002', verification: 'api', isCommissioner: undefined })
  })

  it('requires explicit attestation for a full-league commit when a real member cannot be proven commissioner', async () => {
    getDecryptedAuthMock.mockResolvedValue({ apiKey: 'real-key' })
    mflUserLeaguesFetchMock.mockResolvedValue([{ leagueId: '12345', franchiseId: '0002' }])
    const { assertImportCommissioner } = await import('@/lib/league-import/commissionerGate')
    const result = await assertImportCommissioner({
      appUserId: 'u1',
      provider: 'mfl',
      sourceLeagueId: '2026:12345',
      requireCommissioner: true,
    })
    expect(result.ok).toBe(false)
    expect(result.requiresAttestation).toBe(true)
  })

  it('allows a full-league commit once the member explicitly attests to being commissioner, stamped as attestation not api', async () => {
    getDecryptedAuthMock.mockResolvedValue({ apiKey: 'real-key' })
    mflUserLeaguesFetchMock.mockResolvedValue([{ leagueId: '12345', franchiseId: '0002' }])
    const { assertImportCommissioner } = await import('@/lib/league-import/commissionerGate')
    const result = await assertImportCommissioner({
      appUserId: 'u1',
      provider: 'mfl',
      sourceLeagueId: '2026:12345',
      requireCommissioner: true,
      attestation: { accepted: true, statement: 'I run this league' },
    })
    expect(result.ok).toBe(true)
    expect(result.verification).toBe('attestation')
  })

  it('reports notFound (maps to HTTP 404) for a real invalid MFL league', async () => {
    getDecryptedAuthMock.mockResolvedValue({ apiKey: 'real-key' })
    mflUserLeaguesFetchMock.mockRejectedValue(new MflImportLeagueNotFoundErrorMock('Invalid league ID'))
    const { assertImportCommissioner } = await import('@/lib/league-import/commissionerGate')
    const result = await assertImportCommissioner({ appUserId: 'u1', provider: 'mfl', sourceLeagueId: '2026:99999' })
    expect(result.ok).toBe(false)
    expect(result.notFound).toBe(true)
  })
})

describe('assertImportCommissioner — Sleeper commissioner gate (Phase 2.2)', () => {
  const SLEEPER_UID = '591462610482806784'
  const LEAGUE_ID = '1204903552921649152'

  async function setup(users: unknown) {
    const { prisma } = await import('@/lib/prisma')
    ;(prisma.userProfile.findFirst as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      sleeperUserId: SLEEPER_UID,
      sleeperUsername: 'theciege24',
    })
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => users,
    }) as unknown as typeof fetch
  }

  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('allows full import when the requester is the Sleeper commissioner (is_owner)', async () => {
    await setup([{ user_id: SLEEPER_UID, is_owner: true }])
    const { assertImportCommissioner } = await import('@/lib/league-import/commissionerGate')
    const result = await assertImportCommissioner({
      appUserId: 'u1',
      provider: 'sleeper',
      sourceLeagueId: LEAGUE_ID,
      requireCommissioner: true,
    })
    expect(result.ok).toBe(true)
    expect(result.isCommissioner).toBe(true)
  })

  it('lets a verified member import WITHOUT recording them as commissioner', async () => {
    /*
     * ⚠ THIS TEST USED TO ASSERT ok:false, AND THE BLOCK WAS THE BUG.
     *
     * Most people are not commissioner of most leagues they play in. Blocking
     * them — or, later, showing "Needs your confirmation" and asking them to
     * attest to a role they had just been told they do not hold — stopped the
     * ordinary case and added no fact. Membership is already PROVEN above by
     * resolveImportGate; a non-member never reaches this branch.
     *
     * The property the old assertion was really protecting is unchanged and is
     * asserted explicitly below: they must never be recorded AS commissioner.
     */
    await setup([{ user_id: SLEEPER_UID, is_owner: false }])
    const { assertImportCommissioner } = await import('@/lib/league-import/commissionerGate')
    const result = await assertImportCommissioner({
      appUserId: 'u1',
      provider: 'sleeper',
      sourceLeagueId: LEAGUE_ID,
      requireCommissioner: true,
    })
    expect(result.ok).toBe(true)
    // Still not the commissioner, and the audit trail says so precisely.
    expect(result.isCommissioner).toBe(false)
    expect(result.verification).toBe('member')
    // And nothing asks them to confirm anything.
    expect(result.requiresAttestation).toBeFalsy()
  })

  it('still allows a normal manager for membership/legacy imports (no requireCommissioner)', async () => {
    await setup([{ user_id: SLEEPER_UID, is_owner: false }])
    const { assertImportCommissioner } = await import('@/lib/league-import/commissionerGate')
    const result = await assertImportCommissioner({
      appUserId: 'u1',
      provider: 'sleeper',
      sourceLeagueId: LEAGUE_ID,
    })
    expect(result.ok).toBe(true)
    expect(result.isCommissioner).toBe(false)
  })

  it('⚠ never passes ambiguous metadata off AS commissioner', async () => {
    /*
     * `metadata.is_commissioner` is null on real Sleeper leagues, so absence of
     * the flag must never be read as presence. That is the guarantee, and it
     * still holds: the import proceeds as a MEMBER import, and `isCommissioner`
     * stays false. What changed is that not being the commissioner no longer
     * blocks the import — only the claim.
     */
    await setup([{ user_id: SLEEPER_UID, is_owner: false, metadata: {} }])
    const { assertImportCommissioner } = await import('@/lib/league-import/commissionerGate')
    const result = await assertImportCommissioner({
      appUserId: 'u1',
      provider: 'sleeper',
      sourceLeagueId: LEAGUE_ID,
      requireCommissioner: true,
    })
    expect(result.isCommissioner).toBe(false)
    expect(result.verification).not.toBe('api')
    expect(result.verification).toBe('member')
  })

  it('⚠ still refuses a REPLAYED attestation rather than downgrading it to a member import', async () => {
    /*
     * A confirmation captured for a different league or provider is a replay,
     * and letting it fall through to the member path would quietly retire a
     * guard that exists for a reason. The mismatch is refused explicitly.
     */
    await setup([{ user_id: SLEEPER_UID, is_owner: false }])
    const { assertImportCommissioner } = await import('@/lib/league-import/commissionerGate')
    const result = await assertImportCommissioner({
      appUserId: 'u1',
      provider: 'sleeper',
      sourceLeagueId: LEAGUE_ID,
      requireCommissioner: true,
      attestation: {
        accepted: true,
        confirmedProvider: 'espn',
        confirmedSourceLeagueId: 'some-other-league',
      },
    })
    expect(result.ok).toBe(false)
    expect(result.reason).toContain('different league or provider')
  })

  it('honors metadata.is_commissioner="true" as a secondary commissioner signal', async () => {
    await setup([{ user_id: SLEEPER_UID, is_owner: false, metadata: { is_commissioner: 'true' } }])
    const { assertImportCommissioner } = await import('@/lib/league-import/commissionerGate')
    const result = await assertImportCommissioner({
      appUserId: 'u1',
      provider: 'sleeper',
      sourceLeagueId: LEAGUE_ID,
      requireCommissioner: true,
    })
    expect(result.ok).toBe(true)
    expect(result.isCommissioner).toBe(true)
  })

  it('reports notFound (maps to HTTP 404) when the Sleeper league does not exist', async () => {
    const { prisma } = await import('@/lib/prisma')
    ;(prisma.userProfile.findFirst as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      sleeperUserId: SLEEPER_UID,
      sleeperUsername: 'theciege24',
    })
    global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 404 }) as unknown as typeof fetch
    const { assertImportCommissioner } = await import('@/lib/league-import/commissionerGate')
    const result = await assertImportCommissioner({
      appUserId: 'u1',
      provider: 'sleeper',
      sourceLeagueId: 'deleted-league',
      requireCommissioner: true,
    })
    expect(result.ok).toBe(false)
    expect(result.notFound).toBe(true)
    // The route's status mapping reads THIS, not notFound alone (see commit/route.ts).
    expect(result.status).toBe(404)
  })

  it('distinguishes a 429 (Sleeper rate-limiting us, retry works) from a 404 via `status` — both used to be the same "not reachable" result', async () => {
    const { prisma } = await import('@/lib/prisma')
    ;(prisma.userProfile.findFirst as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      sleeperUserId: SLEEPER_UID,
      sleeperUsername: 'theciege24',
    })
    global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 429 }) as unknown as typeof fetch
    const { assertImportCommissioner } = await import('@/lib/league-import/commissionerGate')
    const result = await assertImportCommissioner({
      appUserId: 'u1',
      provider: 'sleeper',
      sourceLeagueId: LEAGUE_ID,
      requireCommissioner: true,
    })
    expect(result.ok).toBe(false)
    expect(result.notFound).toBeFalsy()
    expect(result.status).toBe(429)
    expect(result.reason).toMatch(/rate-limiting/i)
  })

  it('does not set notFound for a reachability failure that is not a 404, and reports the 5xx via `status`', async () => {
    const { prisma } = await import('@/lib/prisma')
    ;(prisma.userProfile.findFirst as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      sleeperUserId: SLEEPER_UID,
      sleeperUsername: 'theciege24',
    })
    global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 503 }) as unknown as typeof fetch
    const { assertImportCommissioner } = await import('@/lib/league-import/commissionerGate')
    const result = await assertImportCommissioner({
      appUserId: 'u1',
      provider: 'sleeper',
      sourceLeagueId: LEAGUE_ID,
      requireCommissioner: true,
    })
    expect(result.ok).toBe(false)
    expect(result.notFound).toBeFalsy()
    expect(result.status).toBe(503)
    expect(result.reason).toMatch(/having trouble/i)
  })
})

describe('assertImportCommissioner — attestation self-consistency check (Commissioner Import Attestation UI phase, Part 4)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('rejects an attestation whose confirmedProvider does not match this request\'s real provider', async () => {
    espnFetchMock.mockResolvedValue({
      viewerTeamId: '3',
      commissionerTeamIds: [],
      teams: [{ teamId: '3', managerId: 'espn-member-3' }],
    })
    const { assertImportCommissioner } = await import('@/lib/league-import/commissionerGate')
    const result = await assertImportCommissioner({
      appUserId: 'u1',
      provider: 'espn',
      sourceLeagueId: '12345',
      requireCommissioner: true,
      // A stale/malformed client payload claiming it was confirmed for Yahoo, not ESPN.
      attestation: { accepted: true, confirmedProvider: 'yahoo', confirmedSourceLeagueId: '12345' },
    })
    /*
     * ⚠ REFUSED, BUT NOT BY ASKING FOR AN ATTESTATION. This asserted
     * `requiresAttestation`, which was right while ESPN still demanded one. It
     * no longer does — proven membership is the basis — so replying "resubmit
     * with a confirmation" would send the client round a loop it can never
     * finish. The mismatch is reported as what it is instead, matching the
     * sibling branch for the other membership-verified providers.
     */
    expect(result.ok).toBe(false)
    expect(result.reason).toMatch(/different league or provider/i)
  })

  it('rejects an attestation whose confirmedSourceLeagueId does not match this request\'s real league', async () => {
    getDecryptedAuthMock.mockResolvedValue({ apiKey: 'real-key' })
    mflUserLeaguesFetchMock.mockResolvedValue([{ leagueId: '12345', franchiseId: '0002' }])
    const { assertImportCommissioner } = await import('@/lib/league-import/commissionerGate')
    const result = await assertImportCommissioner({
      appUserId: 'u1',
      provider: 'mfl',
      sourceLeagueId: '2026:12345',
      requireCommissioner: true,
      // Confirmed for a different league id than the one actually being committed.
      attestation: { accepted: true, confirmedProvider: 'mfl', confirmedSourceLeagueId: '2026:99999' },
    })
    expect(result.ok).toBe(false)
    expect(result.requiresAttestation).toBe(true)
  })

  it('accepts a real attestation whose confirmedProvider/confirmedSourceLeagueId match this request', async () => {
    getDecryptedAuthMock.mockResolvedValue({ apiKey: 'real-key' })
    mflUserLeaguesFetchMock.mockResolvedValue([{ leagueId: '12345', franchiseId: '0002' }])
    const { assertImportCommissioner } = await import('@/lib/league-import/commissionerGate')
    const result = await assertImportCommissioner({
      appUserId: 'u1',
      provider: 'mfl',
      sourceLeagueId: '2026:12345',
      requireCommissioner: true,
      attestation: { accepted: true, confirmedProvider: 'mfl', confirmedSourceLeagueId: '2026:12345' },
    })
    expect(result.ok).toBe(true)
    expect(result.verification).toBe('attestation')
  })

  it('still accepts a legacy attestation payload with no confirmed fields at all (backward compatible)', async () => {
    getDecryptedAuthMock.mockResolvedValue({ apiKey: 'real-key' })
    mflUserLeaguesFetchMock.mockResolvedValue([{ leagueId: '12345', franchiseId: '0002' }])
    const { assertImportCommissioner } = await import('@/lib/league-import/commissionerGate')
    const result = await assertImportCommissioner({
      appUserId: 'u1',
      provider: 'mfl',
      sourceLeagueId: '2026:12345',
      requireCommissioner: true,
      attestation: { accepted: true },
    })
    expect(result.ok).toBe(true)
    expect(result.verification).toBe('attestation')
  })
})

describe('providerRequiresCommissionerAttestation (client-safe shared classification)', () => {
  it('is true for mfl/espn/yahoo and false for sleeper/fantrax/fleaflicker', async () => {
    const { providerRequiresCommissionerAttestation } = await import('@/lib/league-import/attestationProviders')
    expect(providerRequiresCommissionerAttestation('mfl')).toBe(true)
    expect(providerRequiresCommissionerAttestation('espn')).toBe(true)
    expect(providerRequiresCommissionerAttestation('yahoo')).toBe(true)
    expect(providerRequiresCommissionerAttestation('sleeper')).toBe(false)
    expect(providerRequiresCommissionerAttestation('fantrax')).toBe(false)
    expect(providerRequiresCommissionerAttestation('fleaflicker')).toBe(false)
  })

  it('commissionerGate.ts re-exports the identical array, not a redefinition', async () => {
    const gate = await import('@/lib/league-import/commissionerGate')
    const shared = await import('@/lib/league-import/attestationProviders')
    expect(gate.MEMBERSHIP_VERIFIED_UNDETERMINED_COMMISSIONER).toBe(
      shared.MEMBERSHIP_VERIFIED_UNDETERMINED_COMMISSIONER
    )
  })
})

/*
 * 🛑 THE GATE'S LABEL MAP HELD THREE PROVIDERS, so the other three rendered as their internal ids —
 * "fantrax cannot verify commissioner status automatically" — on the screen, lowercase.
 */
describe('assertImportCommissioner — provider names in messages', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it.each([
    ['fantrax', 'Fantrax'],
    ['fleaflicker', 'Fleaflicker'],
  ] as const)('names %s as "%s" in the attestation prompt', async (provider, label) => {
    getDecryptedAuthMock.mockResolvedValue(null)
    const { assertImportCommissioner } = await import('@/lib/league-import/commissionerGate')
    const result = await assertImportCommissioner({
      appUserId: 'u1',
      provider,
      sourceLeagueId: 'league-1',
      requireCommissioner: true,
    })
    expect(result.requiresAttestation).toBe(true)
    expect(result.reason).toMatch(new RegExp(`^${label} cannot verify`))
    expect(result.reason).not.toMatch(new RegExp(`\b${provider}\b`))
  })

  it('tells an unlinked Sleeper importer where to link it, and what to do if it is linked elsewhere', async () => {
    const { prisma } = await import('@/lib/prisma')
    ;(prisma.userProfile.findFirst as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(null)
    const { assertImportCommissioner } = await import('@/lib/league-import/commissionerGate')
    const result = await assertImportCommissioner({
      appUserId: 'u1',
      provider: 'sleeper',
      sourceLeagueId: '1204903552921649152',
    })
    expect(result.ok).toBe(false)
    expect(result.reason).toContain('Find my leagues')
    expect(result.reason).toMatch(/different AllFantasy login/)
    expect(result.reason).not.toMatch(/commissioner check requires it/)
  })
})
