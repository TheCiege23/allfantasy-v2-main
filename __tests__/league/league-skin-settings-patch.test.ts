import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Prisma } from '@prisma/client'

const m = vi.hoisted(() => ({
  prisma: {
    league: { findFirst: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
    leagueWaiverSettings: { findUnique: vi.fn() },
    leagueSettings: { upsert: vi.fn() },
  },
  upsertWaiverSettings: vi.fn(),
  refreshNextRun: vi.fn(),
  derivedSync: vi.fn(),
  hasAccess: true,
}))

vi.mock('@/lib/prisma', () => ({ prisma: m.prisma }))
vi.mock('@/lib/league/permissions', () => ({ requireCommissionerRole: vi.fn().mockResolvedValue(undefined) }))
vi.mock('@/lib/subscription/EntitlementResolver', () => ({
  EntitlementResolver: vi.fn().mockImplementation(function (this: Record<string, unknown>) {
    this.resolveForUser = vi.fn(async () => ({ hasAccess: m.hasAccess }))
  }),
}))
vi.mock('@/lib/league/league-settings-draft-sync', () => ({ syncDraftSessionFromLeagueSettings: vi.fn() }))
vi.mock('@/lib/live-draft-engine/RosterFitValidation', () => ({ validateDraftRoundsFitRoster: vi.fn() }))
vi.mock('@/lib/league/commissioner-settings-derived-sync', () => ({ syncCommissionerDerivedLeagueState: m.derivedSync }))
vi.mock('@/server/services/commissionerService', () => ({ assertSettingsEditAllowed: vi.fn() }))
vi.mock('@/server/services/auditService', () => ({ logAction: vi.fn().mockResolvedValue(undefined) }))
vi.mock('@/lib/analytics/recordAnalyticsEvent', () => ({ recordProductEvent: vi.fn() }))
vi.mock('@/lib/league-events/publisher', () => ({ publishLeagueFanoutEvent: vi.fn() }))
vi.mock('@/lib/league/structuralSettingsLock', () => ({ structuralPatchRefusal: vi.fn().mockResolvedValue(null) }))
vi.mock('@/lib/waiver-wire/settings-service', () => ({ upsertLeagueWaiverSettings: m.upsertWaiverSettings }))
vi.mock('@/lib/waiver-wire/waiver-state-service', () => ({ refreshLeagueWaiverNextRunAt: m.refreshNextRun }))


// The first successful save loads the whole settings pipeline, which takes far longer than a test should.
vi.setConfig({ testTimeout: 180_000 })

import { executeLeagueSettingsPatch } from '@/lib/league/execute-league-settings-patch'
import { LEAGUE_CUSTOM_SKIN_SETTINGS_KEY as KEY } from '@/lib/league/leagueCustomSkin'

let settingsInDb: Record<string, unknown>
let platform: string

function settingsWrites(): Record<string, unknown>[] {
  return m.prisma.league.update.mock.calls.map((c) => c[0].data).filter((d) => 'settings' in d).map((d) => d.settings)
}

beforeEach(() => {
  vi.clearAllMocks()
  m.hasAccess = true
  platform = 'manual'
  settingsInDb = { af_waiver_extras: { kept: true } }
  const leagueRow = {
    id: 'L', get platform() { return platform }, leagueSize: 12, timezone: 'UTC', teams: [], leagueSettings: null,
    get settings() { return settingsInDb },
  }
  m.prisma.league.findFirst.mockImplementation(async () => leagueRow)
  m.prisma.league.findUnique.mockImplementation(async () => ({ settings: settingsInDb }))
  m.prisma.league.update.mockResolvedValue({})
})

const save = (leagueSkin: unknown) => executeLeagueSettingsPatch('u', { leagueId: 'L', leagueSkin }, { section: 'general' })

describe('the league skin through executeLeagueSettingsPatch', () => {
  it('with AF Commissioner, picking a skin stores it and keeps the other settings', async () => {
    const res = await save('cyberpunk')
    expect(res.status).toBe(200)
    expect(settingsWrites().at(-1)).toEqual({ af_waiver_extras: { kept: true }, [KEY]: 'cyberpunk' })
  })

  it.each(['sleeper', 'yahoo', 'espn', 'fantrax', 'mfl', 'fleaflicker'])(
    'accepts a skin for a league imported from %s, with and without the settings section',
    async (from) => {
      platform = from
      for (const opts of [{ section: 'general' as const }, undefined]) {
        m.prisma.league.update.mockClear()
        const res = await executeLeagueSettingsPatch('u', { leagueId: 'L', leagueSkin: 'noir' }, opts)
        expect(res.status).toBe(200)
        expect(settingsWrites().at(-1)).toEqual({ af_waiver_extras: { kept: true }, [KEY]: 'noir' })
      }
    },
  )

  it('without the plan, picking a skin is refused and nothing is written', async () => {
    m.hasAccess = false
    const res = await save('cyberpunk')
    expect(res.status).toBe(403)
    expect((await res.json()).code).toBe('LEAGUE_SKIN_REQUIRES_AF_COMMISSIONER')
    expect(m.prisma.league.update).not.toHaveBeenCalled()
  })

  it('without the plan, going back to Standard is free and removes the key', async () => {
    m.hasAccess = false
    settingsInDb = { [KEY]: 'cyberpunk', other: 1 }
    for (const off of ['standard', null]) {
      m.prisma.league.update.mockClear()
      const res = await save(off)
      expect(res.status).toBe(200)
      expect(settingsWrites().at(-1)).toEqual({ other: 1 })
    }
  })

  it('without the plan, re-saving the skin the league already has is allowed', async () => {
    m.hasAccess = false
    settingsInDb = { [KEY]: 'cyberpunk' }
    expect((await save('cyberpunk')).status).toBe(200)
  })

  it('rejects a skin that does not exist', async () => {
    const res = await save('vaporwave')
    expect(res.status).toBe(400)
    expect(m.prisma.league.update).not.toHaveBeenCalled()
  })

  it('cannot be set around the plan check through settingsMerge', async () => {
    m.hasAccess = false
    const res = await executeLeagueSettingsPatch('u', { leagueId: 'L', settingsMerge: { [KEY]: 'cyberpunk' } }, { section: 'general' })
    expect(res.status).toBe(400)
    expect(m.prisma.league.update).not.toHaveBeenCalled()
  })
})
