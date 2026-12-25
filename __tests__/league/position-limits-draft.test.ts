/**
 * Which drafts position limits apply to (lib/live-draft-engine/draftPositionLimits.ts): an ordinary draft and an auction.
 * Never one that drafts college players, rookies, or another team's players. Those picks do not land on the lineup the
 * limit is about, and counting them would refuse or skip a player the round is for.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
const h = vi.hoisted(() => ({ league: {} as Record<string, unknown>, session: null as Record<string, unknown> | null, tournament: null as unknown }))
vi.mock('@/lib/prisma', () => ({
  prisma: { league: { findUnique: async () => h.league }, draftSession: { findFirst: async () => h.session } },
}))
vi.mock('@/lib/tournament/seasonDraftRuntime', () => ({ loadSeasonDraftContext: async () => h.tournament }))
vi.mock('@/lib/league/league-draft-template-payload', () => ({ getLeagueDraftTemplatePayload: async () => null }))

import { loadStarterGuard } from '@/lib/live-draft-engine/autopickStarterGuard'
import { loadDraftPositionRule } from '@/lib/live-draft-engine/draftPositionLimits'

const mergedDevy = { devyConfig: { enabled: true, devyRounds: [15, 16] } }
const mergedC2C = { c2cConfig: { enabled: true, collegeRounds: [15, 16] } }

beforeEach(() => {
  h.league = { sport: 'NFL', platform: 'allfantasy', settings: { position_limits: { QB: 2 } } }
  h.session = { draftModeLabel: null, playerPool: null, devyConfig: null, c2cConfig: null, dispersalPoolConfig: null }
  h.tournament = null
})

describe('the drafts position limits apply to', () => {
  it('an ordinary draft: a third quarterback is refused, with the reason', async () => {
    const rule = await loadDraftPositionRule('L')
    expect(rule?.allows(['QB', 'RB'], 'QB')).toBe(true)
    expect(rule?.refusal(['QB', 'QB'], 'QB')).toBe('Position limit: You would have 3 at QB, and this league allows 2.')
  })

  it.each([
    ['a merged Devy draft', mergedDevy],
    ['a merged Campus to Canton draft', mergedC2C],
    ['a rookie draft', { draftModeLabel: 'rookie' }],
    ['a dispersal draft', { draftModeLabel: 'dispersal' }],
  ])('%s has none', async (_name, session) => {
    h.session = { ...h.session, ...session }
    expect(await loadDraftPositionRule('L')).toBeNull()
  })

  it('a published tournament and an imported league have none', async () => {
    h.tournament = { id: 'T' }
    expect(await loadDraftPositionRule('L')).toBeNull()
    h.tournament = null
    h.league = { ...h.league, platform: 'sleeper' }
    expect(await loadDraftPositionRule('L')).toBeNull()
  })

  it('auto-pick in a pro round of a merged draft does not hold two college quarterbacks against the team', async () => {
    h.session = { ...h.session, ...mergedC2C }
    const guard = await loadStarterGuard('L', ['QB', 'QB'], 16, mergedC2C, { round: 3, ownRounds: [15, 16] })
    expect([guard.allows('QB'), guard.withinLimits('QB')]).toEqual([true, true])
    h.session = { ...h.session, c2cConfig: null }
    const ordinary = await loadStarterGuard('L', ['QB', 'QB'], 16, null, { round: 3, ownRounds: [1, 2] })
    expect([ordinary.allows('QB'), ordinary.allows('RB')]).toEqual([false, true])
  })
})
