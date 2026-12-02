/**
 * Who Chimmy drafts as for a seat (owner, 2026-11-29: draft picks follow the personality).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
const h = vi.hoisted(() => ({ owner: 'orphan-1' as string | null }))
vi.mock('@/lib/prisma', () => ({ prisma: { roster: { findUnique: vi.fn(async () => ({ platformUserId: h.owner })) }, league: { findUnique: vi.fn(async () => ({ userId: 'o' })) } } }))
vi.mock('@/lib/subscription/EntitlementResolver', () => ({ EntitlementResolver: class { resolveForUser = vi.fn(async () => ({ hasAccess: true })) } }))

import { chimmyDraftPersonalityFor } from '@/lib/inactive-manager/chimmyDraftPersonality'
import { resolveManagerProfile } from '@/lib/inactive-manager/managerProfile'

const settings = (autopilot: Record<string, unknown> | null) => ({
  af_managed_lineups: { r1: { since: 's', byUserId: 'c', ownerUserId: 'orphan-1', ...(autopilot ? { autopilot: { since: 's', byUserId: 'c', style: 'win_now', ...autopilot } } : {}) } },
})

beforeEach(() => { h.owner = 'orphan-1' })

describe('chimmyDraftPersonalityFor', () => {
  it('the personality the commissioner chose', async () => {
    expect(await chimmyDraftPersonalityFor('L', settings({ personality: 'ZERO_RB' }), 'r1')).toBe('ZERO_RB')
  })
  it('none chosen: the same one the season uses, so the team drafts and plays as one manager', async () => {
    expect(await chimmyDraftPersonalityFor('L', settings({}), 'r1')).toBe(resolveManagerProfile({ rosterId: 'r1', style: 'win_now' }).personality)
  })
  it('null once a person has taken the team over', async () => {
    h.owner = 'user-42'
    expect(await chimmyDraftPersonalityFor('L', settings({ personality: 'ZERO_RB' }), 'r1')).toBeNull()
  })
  it('null for lineup-only mode and for teams Chimmy does not run', async () => {
    expect(await chimmyDraftPersonalityFor('L', settings(null), 'r1')).toBeNull()
    expect(await chimmyDraftPersonalityFor('L', settings({ personality: 'ZERO_RB' }), 'r9')).toBeNull()
  })
})
