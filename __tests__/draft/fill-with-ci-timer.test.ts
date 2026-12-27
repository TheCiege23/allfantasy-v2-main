/**
 * "Fill with CI" (POST /api/leagues/[leagueId]/fill-empty-slots) sets a 30s pick clock. It must
 * write that clock to EVERY store that carries one — including `League.settings.draft_timer_seconds`
 * (via updateDraftConfigForLeague), which is what the commissioner Draft tab reads. Before, only the
 * draft session and LeagueSettings.pickTimerPreset were written, so the tab kept showing the old
 * clock and its Save wrote it back.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  updateDraftConfigForLeague: vi.fn(),
  draftSessionUpdate: vi.fn(),
  leagueSettingsUpsert: vi.fn(),
  existingTeams: [{ id: 't1' }] as Array<{ id: string }>,
  savedOrder: null as { draftOrderMethod: string; draftOrderSlots: unknown } | null,
}))

vi.mock('next-auth', () => ({ getServerSession: vi.fn().mockResolvedValue({ user: { id: 'u1' } }) }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/commissioner/permissions', () => ({ assertCommissioner: vi.fn().mockResolvedValue(undefined) }))
vi.mock('@/lib/tournament/seasonDraftMutationGate', () => ({ isSeasonTournamentDraft: vi.fn().mockResolvedValue(false), SEASON_DRAFT_MUTATION_BLOCKED: 'blocked' }))
vi.mock('@/lib/draft-strategies/strategyDefinitions', () => ({ getRandomStrategy: () => ({ id: 's', name: 'S', archetypeId: 'a' }) }))
vi.mock('@/lib/draft-strategies/strategyTracker', () => ({ createStrategyLog: vi.fn(), initializeDraftStrategyTracking: vi.fn() }))
vi.mock('@/lib/live-draft-engine/DraftSessionService', () => ({
  getOrCreateDraftSession: vi.fn().mockResolvedValue({ session: { id: 'ds1' } }),
  buildSessionSnapshot: vi.fn(),
}))
vi.mock('@/server/services/leagueLifecycleService', () => ({ transitionLeagueState: vi.fn().mockResolvedValue(undefined) }))
vi.mock('@/lib/draft-defaults/DraftVariantSettingsHub', () => ({
  updateDraftConfigForLeague: (...a: unknown[]) => m.updateDraftConfigForLeague(...a),
}))
vi.mock('@/lib/prisma', () => {
  let n = 0
  return {
    prisma: {
      league: { findUnique: vi.fn().mockResolvedValue({ leagueSize: 3 }) },
      leagueTeam: {
        findMany: vi.fn(async () => (m.existingTeams.length >= 3
          ? m.existingTeams.map((t) => ({ ...t, externalId: `r-${t.id}`, teamName: t.id, ownerName: t.id, avatarUrl: null }))
          : m.existingTeams)),
        create: vi.fn(async ({ data }: any) => { const row = { id: `new-${++n}`, ...data }; m.existingTeams.push({ id: row.id }); return row }),
      },
      roster: { create: vi.fn(async () => ({ id: `roster-${++n}` })) },
      draftSession: { update: (...a: unknown[]) => m.draftSessionUpdate(...a) },
      leagueSettings: { findUnique: vi.fn(async () => m.savedOrder), upsert: (...a: unknown[]) => m.leagueSettingsUpsert(...a) },
    },
  }
})
// Routes ask lib/league/commissionerAccess.ts (2026-11-16); this defers to the old check this test mocks.
vi.mock('@/lib/league/commissionerAccess', async () => (await import('../helpers/commissionerAccessMock')).accessFromLegacyMocks())

import { POST } from '@/app/api/leagues/[leagueId]/fill-empty-slots/handler'
import { FILL_WITH_CI_PICK_TIMER_SECONDS } from '@/lib/draft/draftSettingsPolicy'

describe('Fill with CI — one pick clock everywhere', () => {
  beforeEach(() => {
    m.existingTeams = [{ id: 't1' }]
    m.savedOrder = null
    m.updateDraftConfigForLeague.mockReset().mockResolvedValue(undefined)
    m.draftSessionUpdate.mockReset().mockResolvedValue({})
    m.leagueSettingsUpsert.mockReset().mockResolvedValue({})
  })

  it('writes the same 30s clock to the session, LeagueSettings and the Draft tab’s config, and returns it', async () => {
    const res = await POST(new Request('http://x/api/leagues/l1/fill-empty-slots', { method: 'POST' }) as any, {
      params: Promise.resolve({ leagueId: 'l1' }),
    })
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(FILL_WITH_CI_PICK_TIMER_SECONDS).toBe(30)
    expect(m.draftSessionUpdate.mock.calls[0]![0].data.timerSeconds).toBe(30)
    expect(m.leagueSettingsUpsert.mock.calls[0]![0].update.pickTimerPreset).toBe('30s')
    expect(m.updateDraftConfigForLeague).toHaveBeenCalledWith('l1', { timer_seconds: 30 })
    expect(body).toMatchObject({ ok: true, teamsCreated: 2, pickTimerSeconds: 30, cpuAutoPick: true })
    expect(body.message).not.toMatch(/\bAI\b/)
  })

  /** 2026-12-27: it shuffled the whole order again, so an order set by hand was gone with the last empty seat. */
  it('an order the commissioner set by hand stays, and the new team goes last', async () => {
    for (let run = 0; run < 12; run += 1) {
      m.existingTeams = [{ id: 't1' }, { id: 't2' }]
      m.savedOrder = { draftOrderMethod: 'manual', draftOrderSlots: [{ slot: 1, ownerId: 't2' }, { slot: 2, ownerId: 't1' }] }
      m.draftSessionUpdate.mockClear()
      const res = await POST(new Request('http://x', { method: 'POST' }) as any, { params: Promise.resolve({ leagueId: 'l1' }) })
      expect(res.status).toBe(200)
      const seats = m.draftSessionUpdate.mock.calls[0]![0].data.slotOrder as Array<{ slot: number; rosterId: string }>
      expect(seats.map((s) => s.slot)).toEqual([1, 2, 3])
      expect(seats.slice(0, 2).map((s) => s.rosterId)).toEqual(['r-t2', 'r-t1'])
    }
  })

  it('a drawn order is still shuffled with the new team in it', async () => {
    const firsts = new Set<string>()
    for (let run = 0; run < 60; run += 1) {
      m.existingTeams = [{ id: 't1' }, { id: 't2' }]
      m.savedOrder = { draftOrderMethod: 'randomize', draftOrderSlots: [{ slot: 1, ownerId: 't2' }, { slot: 2, ownerId: 't1' }] }
      m.draftSessionUpdate.mockClear()
      await POST(new Request('http://x', { method: 'POST' }) as any, { params: Promise.resolve({ leagueId: 'l1' }) })
      firsts.add(m.draftSessionUpdate.mock.calls[0]![0].data.slotOrder[0].rosterId)
    }
    expect(firsts.size).toBeGreaterThan(1)
  })
})
