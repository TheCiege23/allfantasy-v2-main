// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/prisma', () => ({ prisma: {} }))

import { evaluateCareerJoinGate, linkSkipsCareerGate } from '@/lib/league-join/careerJoinGate'

/**
 * Owner, 2026-12-02: "anyone I share my link with joins straight away". A league's level comes from its
 * commissioner, so a level-14 commissioner's invite link held every new (level 1) player for approval. A league
 * that is not openly listed on Find a League publishes no link, so holding one means the commissioner shared it and
 * the Career Level check does not apply. An openly listed league shows the same `/join?code=` to everyone, so the
 * check stays there.
 */

const newPlayer = 'new-player'
// The joiner is level 1; the league was saved at level 14 (band 11–17).
const db = {
  userProfile: { findMany: vi.fn(async () => [{ userId: newPlayer, xpLevel: 1, xpTotal: null }]) },
  league: { findUnique: vi.fn() },
} as never

const league = (settings: Record<string, unknown>) => ({
  userId: 'commish',
  settings: { league_finder_rank_window: { creatorRankLevel: 14 }, ...settings },
})

const LISTED = { league_privacy_visibility: 'public', inviteCode: 'KN2026' }

describe('a link into a league that is not openly listed skips the Career Level check', () => {
  it('a private league lets a level-1 player in through the link', async () => {
    const gate = await evaluateCareerJoinGate(newPlayer, 'L1', league({ inviteCode: 'KN2026' }), db)
    expect(gate).toMatchObject({ userLevel: 1, leagueLevel: 14, band: [11, 17], canJoin: true })
  })

  it('a public league whose invite link is switched off publishes no link, so it skips the check too', async () => {
    const gate = await evaluateCareerJoinGate(newPlayer, 'L1', league({ ...LISTED, league_allow_invite_link: false }), db)
    expect(gate?.canJoin).toBe(true)
  })

  it('an openly listed league keeps the check: its link is on a public card', async () => {
    const gate = await evaluateCareerJoinGate(newPlayer, 'L1', league(LISTED), db)
    expect(gate).toMatchObject({ band: [11, 17], canJoin: false })
  })

  it('an openly listed league still honours a per-manager exception', async () => {
    const gate = await evaluateCareerJoinGate(
      newPlayer,
      'L1',
      league({ ...LISTED, classExceptions: [{ userId: newPlayer, grantedAt: '2026-12-02T00:00:00Z', via: 'request' }] }),
      db,
    )
    expect(gate?.canJoin).toBe(true)
  })

  it('linkSkipsCareerGate reads the same listing rule Find a League does', () => {
    expect(linkSkipsCareerGate(null)).toBe(true)
    expect(linkSkipsCareerGate({ inviteCode: 'X' })).toBe(true)
    expect(linkSkipsCareerGate(LISTED)).toBe(false)
    expect(linkSkipsCareerGate({ publicDashboard: true, inviteCode: 'X' })).toBe(false)
    expect(linkSkipsCareerGate({ league_privacy_visibility: 'public' })).toBe(true) // no code, nothing published
  })
})
