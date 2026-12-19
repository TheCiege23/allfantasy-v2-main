import { describe, expect, it } from 'vitest'
import { resolveViewerLeagueCommissioner, sidebarViewerIsCommissioner } from '@/lib/dashboard/get-dashboard-league-list'

describe('resolveViewerLeagueCommissioner', () => {
  const owner = 'owner-id'
  const member = 'member-id'

  it('returns true when viewer owns a manual league row', () => {
    expect(
      resolveViewerLeagueCommissioner({
        platform: 'manual',
        leagueRowOwnerId: owner,
        viewerUserId: owner,
        leagueIsCommissionerFlag: true,
      }),
    ).toBe(true)
  })

  it('returns true when viewer is COMMISSIONER via RedraftLeagueMember (not league row owner)', () => {
    expect(
      resolveViewerLeagueCommissioner({
        platform: 'manual',
        leagueRowOwnerId: owner,
        viewerUserId: member,
        leagueIsCommissionerFlag: false,
        membershipRole: 'COMMISSIONER',
      }),
    ).toBe(true)
  })

  it('returns false for unrelated member without commissioner role', () => {
    expect(
      resolveViewerLeagueCommissioner({
        platform: 'manual',
        leagueRowOwnerId: owner,
        viewerUserId: member,
        leagueIsCommissionerFlag: false,
        membershipRole: 'MEMBER',
      }),
    ).toBe(false)
  })

  it('returns true when viewer team row is commissioner', () => {
    expect(
      resolveViewerLeagueCommissioner({
        platform: 'sleeper',
        leagueRowOwnerId: owner,
        viewerUserId: member,
        leagueIsCommissionerFlag: false,
        membershipRole: 'MEMBER',
        team: { isCommissioner: true, isCoCommissioner: false },
      }),
    ).toBe(true)
  })

  it('returns true for co-commissioner team row', () => {
    expect(
      resolveViewerLeagueCommissioner({
        platform: 'manual',
        leagueRowOwnerId: owner,
        viewerUserId: member,
        leagueIsCommissionerFlag: false,
        team: { isCommissioner: false, isCoCommissioner: true },
      }),
    ).toBe(true)
  })
})

describe('hosted sidebar roles', () => {
  const row = { platform: 'manual', userId: 'host', isCommissioner: true, teams: [], redraftMembers: [] }

  it('does not transfer the host flag to managers or imported league owners without a grant', () => {
    expect(sidebarViewerIsCommissioner(row, 'member', null)).toBe(false)
    expect(sidebarViewerIsCommissioner({ ...row, platform: 'sleeper', isCommissioner: false }, 'host', null)).toBe(false)
    expect(sidebarViewerIsCommissioner({ ...row, isCommissioner: false }, 'host', null)).toBe(true)
    expect(sidebarViewerIsCommissioner({ ...row, platform: 'sleeper' }, 'host', null)).toBe(true)
  })

  it('recognizes team, membership, and teamless commissioner grants', () => {
    const base = { ...row, isCommissioner: false }
    const team = { isCommissioner: false, isCoCommissioner: false }
    for (const grant of [{ isCommissioner: true }, { isCoCommissioner: true }]) {
      expect(sidebarViewerIsCommissioner({ ...base, teams: [team, { ...team, ...grant }] }, 'viewer', null)).toBe(true)
    }
    expect(sidebarViewerIsCommissioner({ ...base, redraftMembers: [{ role: 'COMMISSIONER' }] }, 'viewer', null)).toBe(true)
    expect(sidebarViewerIsCommissioner({ ...base, redraftMembers: [{ role: 'MEMBER' }] }, 'viewer', null)).toBe(false)
    for (const key of ['tournamentCoCommissionerIds', 'importCoCommissionerIds']) {
      expect(sidebarViewerIsCommissioner(base, 'viewer', { [key]: ['viewer'] })).toBe(true)
      expect(sidebarViewerIsCommissioner(base, 'other', { [key]: ['viewer'] })).toBe(false)
    }
  })
})
