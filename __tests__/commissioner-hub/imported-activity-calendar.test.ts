import { expect, it, vi } from 'vitest'

const reads = vi.hoisted(() => ({
  league: vi.fn(),
  teams: vi.fn(),
  events: vi.fn(),
  profiles: vi.fn(),
  contacts: vi.fn(async () => [{ entityId: 'one', afterState: { manager: 'provider-one' }, createdAt: new Date('2026-10-29T12:00:00Z'), user: { displayName: 'Commissioner One' } }]),
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    league: { findUnique: reads.league },
    leagueTeam: { findMany: reads.teams },
    decisionOsImportedActivity: { findMany: reads.events },
    userProfile: { findMany: reads.profiles },
    leagueAuditLog: { findMany: reads.contacts },
  },
}))
vi.mock('@/lib/guillotine/eliminatedTeams', () => ({
  readEliminatedTeams: async () => ({ rosterIds: new Set(), teamIds: new Set(['chopped']) }),
}))
vi.mock('@/lib/commissioner-hub/ownerLastAction', () => ({ loadOwnerLastActions: vi.fn() }))

import { readActivityCalendar } from '@/lib/core-app/commissioner/activityCalendarReads'

it('attributes imported activity to both trade participants across sibling league imports', async () => {
  const now = new Date('2026-10-31T12:00:00Z')
  reads.league.mockResolvedValue({
    id: 'our-import', platform: 'sleeper', platformLeagueId: 'provider-league', leagueType: 'dynasty',
    status: 'in_season', lastSyncedAt: now, settings: { commissionerManagerFollowUp: { inSeasonDays: 7, offseasonDays: 30 } },
  })
  reads.teams.mockResolvedValue([
    { id: 'one', externalId: '1', platformUserId: 'provider-one', teamName: 'Team One' },
    { id: 'two', externalId: '2', platformUserId: 'provider-two', teamName: 'Team Two' },
    { id: 'chopped', externalId: '3', platformUserId: 'provider-three', teamName: 'Team Three' },
  ])
  reads.profiles.mockResolvedValue([{ userId: 'linked-user', sleeperUserId: 'provider-two' }])
  reads.events.mockResolvedValue([{
    rosterId: null, externalManagerId: null, occurredAt: new Date('2026-10-20T18:00:00Z'),
    normalized: { managerKeys: ['sleeper:provider-one', 'linked-user', 'sleeper:provider-three'] },
  }])

  const calendar = await readActivityCalendar('our-import', now)

  expect(reads.events).toHaveBeenCalledWith(expect.objectContaining({
    where: expect.objectContaining({
      OR: [{ afLeagueId: 'our-import' }, { provider: 'sleeper', providerLeagueId: 'provider-league' }],
    }),
  }))
  expect(calendar?.rows[0]?.contact).toMatchObject({ by: 'Commissioner One', at: '2026-10-29T12:00:00.000Z' })
  expect(calendar?.rows).toEqual(['one', 'two'].map((id) => expect.objectContaining({
    id, activeDays: ['2026-10-20'], activeWeeks: ['2026-10-19'],
    months: { '2026-10': ['2026-10-20'] }, daysSinceLast: 11, inactivityExpected: true, followUp: true,
  })))
})
