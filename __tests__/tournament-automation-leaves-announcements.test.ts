// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Two jobs run on the hour for a tournament. This one used to mark every due announcement posted without sending it,
 * and the sender (`postDueTournamentAnnouncements`) only sends unposted rows: whichever ran first decided whether a
 * scheduled message reached anyone. Here both run in the bad order against one shared list.
 */
const m = vi.hoisted(() => ({
  rows: [] as Array<{ id: string; tournamentId: string; title: string; content: string; isPosted: boolean; scheduledFor: Date | null; [k: string]: unknown }>,
  dispatch: vi.fn(async () => undefined),
}))

type Where = { id?: string; isPosted?: boolean }
const matches = (row: { id: string; isPosted: boolean }, where: Where) =>
  (where.isPosted === undefined || row.isPosted === where.isPosted) && (where.id === undefined || row.id === where.id)

vi.mock('@/lib/prisma', () => ({
  prisma: {
    tournamentShell: { findMany: async () => [{ id: 't1', status: 'active', currentRoundNumber: 1, rounds: [{ roundNumber: 1, weekEnd: 4 }] }] },
    tournamentLeague: { findMany: async () => [] },
    legacyTournament: { findMany: async () => [] },
    tournamentAuditLog: { create: async () => ({}) },
    tournamentAnnouncement: {
      findMany: async ({ where }: { where: Where }) => m.rows.filter((r) => matches(r, where)).map((r) => ({ ...r })),
      update: async ({ where, data }: { where: Where; data: Record<string, unknown> }) => { for (const r of m.rows) if (matches(r, where)) Object.assign(r, data); return {} },
      updateMany: async ({ where, data }: { where: Where; data: Record<string, unknown> }) => { const hit = m.rows.filter((r) => matches(r, where)); for (const r of hit) Object.assign(r, data); return { count: hit.length } },
    },
  },
}))
vi.mock('@/lib/tournament/advancementEngine', () => ({ calculateLeagueStandings: vi.fn() }))
vi.mock('@/lib/tournament/redraftScheduler', () => ({ handleRoundTransition: vi.fn() }))
vi.mock('@/app/api/cron/_auth', () => ({ requireCronAuth: () => true }))
vi.mock('@/lib/production-health/syncJobRunTelemetry', () => ({ withSyncJobRun: (_m: unknown, fn: () => unknown) => fn() }))
vi.mock('@/lib/notifications/NotificationDispatcher', () => ({ dispatchNotification: m.dispatch }))
vi.mock('@/lib/tournament/standingsBoard', () => ({
  getTournamentStandingsBoard: async () => ({
    tournamentId: 't1', name: 'KBI', roundNumber: 1, advancersPerLeague: 0, wildcardCount: 1, bubbleEnabled: false, bubbleSize: 0,
    tiebreakerMode: 'points_for', unmatchedTotal: 0, oldestUpdatedAt: null,
    conferences: [{ id: 'c1', name: 'BLACK', colorHex: null, qualifyingCount: 1, conferencePoints: 0, leagues: [{
      tournamentLeagueId: 'tl1', leagueId: 'lg1', name: 'BEAST', unmatchedCount: 0, unclaimedTeams: [], oldestUpdatedAt: null,
      rows: [{ leagueParticipantId: 'lp', participantId: 'p', userId: 'u', displayName: 'Ana', wins: 1, losses: 1, ties: 0, pointsFor: 100,
        pointsAgainst: 90, appUserId: 'app-ana', leagueRank: 1, conferenceRank: 1, unmatched: false, matchedBy: 'platformUserId', standing: 'in' }],
    }] }],
  }),
}))

import { GET } from '@/app/api/tournament/automation/route'
import { postDueTournamentAnnouncements } from '@/lib/tournament/postDueAnnouncements'

beforeEach(() => {
  m.dispatch.mockClear()
  m.rows = [{ id: 'a1', tournamentId: 't1', title: 'Redraft is open', content: 'You advanced.', isPosted: false, targetAudience: 'standing:in',
    scheduledFor: new Date(Date.now() - 60_000), postedAt: null, authorId: 'commish', type: 'broadcast', tournament: { commissionerId: 'commish' } }]
})

describe('a scheduled tournament message', () => {
  it('🛑 is still sent when the automation job runs first', async () => {
    await GET(new Request('http://localhost/api/tournament/automation') as never)
    expect(m.rows[0].isPosted).toBe(false)
    await postDueTournamentAnnouncements()
    expect(m.dispatch).toHaveBeenCalledTimes(1)
    expect(m.rows[0].isPosted).toBe(true)
  })
})
