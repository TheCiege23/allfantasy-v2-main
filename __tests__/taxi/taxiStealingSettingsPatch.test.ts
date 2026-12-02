/** Taxi stealing: an AF Commissioner rule saved through settingsMerge; switching it off is free, and its claims cannot be written as a setting. */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  hasSub: false,
  /** The plan of the commissioner making the save, when that is not the owner. */
  actorHasSub: false,
  prisma: {
    league: { findFirst: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
    appUser: { findUnique: vi.fn(async () => null) },
    leagueWaiverSettings: { findUnique: vi.fn() },
    leagueSettings: { upsert: vi.fn() },
  },
}))

vi.mock('@/lib/prisma', () => ({ prisma: m.prisma }))
vi.mock('@/lib/league/permissions', () => ({ requireCommissionerRole: vi.fn().mockResolvedValue(undefined) }))
vi.mock('@/lib/subscription/EntitlementResolver', () => ({
  EntitlementResolver: vi.fn().mockImplementation(function (this: Record<string, unknown>) {
    // `hasSub` is the league OWNER's plan, the one switching the rule on now checks (owner, 2026-11-30).
    this.resolveForUser = vi.fn(async (userId: string) => ({ hasAccess: userId === 'owner' ? m.hasSub : m.actorHasSub }))
  }),
}))
vi.mock('@/lib/league/league-settings-draft-sync', () => ({ syncDraftSessionFromLeagueSettings: vi.fn() }))
vi.mock('@/lib/live-draft-engine/RosterFitValidation', () => ({ validateDraftRoundsFitRoster: vi.fn() }))
vi.mock('@/lib/league/commissioner-settings-derived-sync', () => ({ syncCommissionerDerivedLeagueState: vi.fn() }))
vi.mock('@/server/services/commissionerService', () => ({ assertSettingsEditAllowed: vi.fn() }))
vi.mock('@/server/services/auditService', () => ({ logAction: vi.fn().mockResolvedValue(undefined) }))
vi.mock('@/lib/analytics/recordAnalyticsEvent', () => ({ recordProductEvent: vi.fn() }))
vi.mock('@/lib/league-events/publisher', () => ({ publishLeagueFanoutEvent: vi.fn() }))
vi.mock('@/lib/league/structuralSettingsLock', () => ({ structuralPatchRefusal: vi.fn().mockResolvedValue(null) }))
vi.mock('@/lib/waiver-wire/settings-service', () => ({ upsertLeagueWaiverSettings: vi.fn() }))
vi.mock('@/lib/waiver-wire/waiver-state-service', () => ({ refreshLeagueWaiverNextRunAt: vi.fn() }))

import { executeLeagueSettingsPatch } from '@/lib/league/execute-league-settings-patch'

let settingsInDb: Record<string, unknown>

beforeEach(() => {
  vi.clearAllMocks()
  settingsInDb = { inviteCode: 'KEEP-ME' }
  // A snapshot, as Prisma returns: later writes do not mutate an object already read.
  m.prisma.league.findFirst.mockImplementation(async () => ({
    id: 'L', userId: 'owner', platform: 'manual', leagueSize: 12, timezone: 'UTC', teams: [], leagueSettings: null,
    waiverSchedule: null, waiverProcessTime: '02:00',
    settings: structuredClone(settingsInDb),
  }))
  m.prisma.league.findUnique.mockImplementation(async () => ({ settings: structuredClone(settingsInDb) }))
  m.prisma.league.update.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => {
    if ('settings' in data) settingsInDb = structuredClone(data.settings as Record<string, unknown>)
    return {}
  })
})

beforeEach(() => {
  m.hasSub = false
  m.actorHasSub = false
})

describe('executeLeagueSettingsPatch: taxi_stealing', () => {
  it('stores the rule on the AF Commissioner plan, in the shape the reader knows', async () => {
    m.hasSub = true
    const res = await executeLeagueSettingsPatch('u', { leagueId: 'L', settingsMerge: { taxi_stealing: { enabled: true, protectHours: 24, extra: 'dropped' } } })
    expect(res.status).toBe(200)
    expect(settingsInDb.taxi_stealing).toEqual({ enabled: true, protectHours: 24, claimsPerSeason: 1 })
    expect(settingsInDb.inviteCode).toBe('KEEP-ME')
  })

  it('refuses to switch it on without the plan; switching it off is free', async () => {
    expect((await executeLeagueSettingsPatch('u', { leagueId: 'L', settingsMerge: { taxi_stealing: { enabled: true } } })).status).toBe(403)
    expect(m.prisma.league.update).not.toHaveBeenCalled()
    settingsInDb.taxi_stealing = { enabled: true, protectHours: 72, claimsPerSeason: 2 }
    const res = await executeLeagueSettingsPatch('u', { leagueId: 'L', settingsMerge: { taxi_stealing: { enabled: false } } })
    expect(res.status).toBe(200)
    expect(settingsInDb.taxi_stealing).toEqual({ enabled: false, protectHours: 72, claimsPerSeason: 2 })
  })

  it('refuses a value the reader would not keep', async () => {
    m.hasSub = true
    for (const bad of [{ enabled: 'yes' }, { protectHours: 36 }, { claimsPerSeason: 4 }, 'on']) {
      expect((await executeLeagueSettingsPatch('u', { leagueId: 'L', settingsMerge: { taxi_stealing: bad } })).status).toBe(400)
    }
  })

  it('never writes the claims as a setting, even on the plan', async () => {
    m.hasSub = true
    const res = await executeLeagueSettingsPatch('u', { leagueId: 'L', settingsMerge: { taxi_steal_claims: [{ id: 'forged', status: 'stolen' }] } })
    expect(res.status).toBe(400)
    expect(m.prisma.league.update).not.toHaveBeenCalled()
  })

  describe('whose plan counts: the league OWNER\'s (owner, 2026-11-30)', () => {
    it('a co-commissioner WITHOUT the plan can switch it on when the owner has it', async () => {
      m.hasSub = true
      m.actorHasSub = false
      expect((await executeLeagueSettingsPatch('co', { leagueId: 'L', settingsMerge: { taxi_stealing: { enabled: true } } })).status).toBe(200)
    })

    it('a co-commissioner WITH the plan cannot switch on a rule the owner\'s plan would then refuse on every use', async () => {
      m.hasSub = false
      m.actorHasSub = true
      const res = await executeLeagueSettingsPatch('co', { leagueId: 'L', settingsMerge: { taxi_stealing: { enabled: true } } })
      expect(res.status).toBe(403)
      expect((await res.json()).error).toBe('Taxi stealing is part of the league owner’s AF Commissioner plan.')
      expect(m.prisma.league.update).not.toHaveBeenCalled()
    })
  })
})
