// @vitest-environment node
import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({
  league: { findUnique: vi.fn() },
  userProfile: { findMany: vi.fn() },
}))
vi.mock('@/lib/prisma', () => ({ prisma: db }))

import { careerJoinRefusal, evaluateCareerJoinGate } from '@/lib/league-join/careerJoinGate'

beforeEach(() => {
  db.league.findUnique.mockReset()
  db.userProfile.findMany.mockResolvedValue([
    { userId: 'u', xpTotal: 5500n },
    { userId: 'other', xpTotal: 5500n },
    { userId: 'owner', xpTotal: 32000n },
  ])
})

// Discovery applies this rank decision to its separate approval requests.
const LISTED = { league_privacy_visibility: 'public', inviteCode: 'CODE1' }

describe('Career Level joins', () => {
  it('allows a three-level gap and refuses four in a league listed on Find a League', async () => {
    db.league.findUnique.mockResolvedValueOnce({ userId: 'owner', settings: { creatorRankLevel: 11, ...LISTED } })
    expect(await evaluateCareerJoinGate('u', 'L')).toMatchObject({ userLevel: 8, leagueLevel: 11, canJoin: true })
    db.league.findUnique.mockResolvedValueOnce({ userId: 'owner', settings: { creatorRankLevel: 12, ...LISTED } })
    const refused = await evaluateCareerJoinGate('u', 'L')
    expect(refused).toMatchObject({ userLevel: 8, leagueLevel: 12, band: [9, 15], canJoin: false })
    expect(careerJoinRefusal(refused!, 'L')).toMatchObject({ code: 'CAREER_LEVEL_GATE_BLOCKED', canRequest: true, leagueId: 'L' })
  })

  it('lets any level in through the link of a league that is not listed (private, or its public link switched off)', async () => {
    for (const settings of [{ creatorRankLevel: 20, league_privacy_visibility: 'private', inviteCode: 'CODE1' }, { creatorRankLevel: 20, ...LISTED, league_allow_invite_link: false }]) {
      db.league.findUnique.mockResolvedValueOnce({ userId: 'owner', settings })
      expect(await evaluateCareerJoinGate('u', 'L')).toMatchObject({ userLevel: 8, leagueLevel: 20, canJoin: true })
    }
  })

  it('uses the older league’s owner level and grants an exception to one manager', async () => {
    db.league.findUnique.mockResolvedValue({
      userId: 'owner',
      settings: { ...LISTED, classExceptions: [{ userId: 'u', grantedBy: 'owner', via: 'request' }] },
    })
    expect(await evaluateCareerJoinGate('u', 'L')).toMatchObject({ leagueLevel: 13, canJoin: true })
    expect(await evaluateCareerJoinGate('other', 'L')).toMatchObject({ leagueLevel: 13, canJoin: false })
  })

  it('cannot authorize an unverifiable join when the rank query fails', async () => {
    db.league.findUnique.mockRejectedValueOnce(new Error('database unavailable'))
    await expect(evaluateCareerJoinGate('u', 'L')).rejects.toThrow('database unavailable')
  })

  it('uses Career Levels for a notice after invite membership rather than for approval', () => {
    const code = readFileSync('app/api/leagues/join/route.ts', 'utf8')
    const tracked = readFileSync('lib/invite-engine/InviteEngine.ts', 'utf8')
    const claim = readFileSync('app/api/league/invite/claim/route.ts', 'utf8')
    for (const route of [code, tracked, claim]) expect(route).not.toContain('evaluateCareerJoinGate')
    expect(code).toContain("inviteAlert: 'all-joins'")
    expect(tracked).toMatch(/!result\.alreadyMember && !result\.pendingReview[\s\S]*notifyCommissionerOfInviteRankGap/)
    expect(claim).toContain('notifyCommissionerOfInviteRankGap(invite.leagueId, userId)')

    for (const path of ['app/api/invite/preview/route.ts', 'app/api/leagues/join/preview/route.ts', 'app/api/league/invite/route.ts']) {
      expect(readFileSync(path, 'utf8')).not.toContain('careerBlocked')
    }
  })
})
