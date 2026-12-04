/**
 * Dynasty best ball switched by the commissioner (lib/dynasty/dynastyBestBall.ts) through settingsMerge: a pro
 * dynasty league AllFantasy runs, before the draft only, and both keys always written together.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  prisma: {
    league: { findFirst: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
    leagueWaiverSettings: { findUnique: vi.fn() },
    leagueSettings: { upsert: vi.fn() },
  },
}))

vi.mock('@/lib/prisma', () => ({ prisma: m.prisma }))
vi.mock('@/lib/league/permissions', () => ({ requireCommissionerRole: vi.fn().mockResolvedValue(undefined) }))
vi.mock('@/lib/subscription/EntitlementResolver', () => ({
  EntitlementResolver: vi.fn().mockImplementation(function (this: Record<string, unknown>) {
    this.resolveForUser = vi.fn().mockResolvedValue({ hasAccess: false })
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
import { lineupSetsItself } from '@/lib/guillotine/guillotineBestBall'

let settingsInDb: Record<string, unknown>
let row: Record<string, unknown>

beforeEach(() => {
  vi.clearAllMocks()
  settingsInDb = { inviteCode: 'KEEP-ME' }
  row = { leagueType: 'dynasty', isDynasty: true, platform: 'manual', status: 'pre_draft' }
  m.prisma.league.findFirst.mockImplementation(async () => ({
    id: 'L', leagueSize: 12, timezone: 'UTC', teams: [], leagueSettings: null, waiverSchedule: null, waiverProcessTime: '02:00',
    ...row,
    settings: structuredClone(settingsInDb),
  }))
  m.prisma.league.findUnique.mockImplementation(async () => ({ settings: structuredClone(settingsInDb) }))
  m.prisma.league.update.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => {
    if ('settings' in data) settingsInDb = structuredClone(data.settings as Record<string, unknown>)
    return {}
  })
})

const save = (value: unknown) => executeLeagueSettingsPatch('u', { leagueId: 'L', settingsMerge: { dynasty_best_ball: value } })

describe('executeLeagueSettingsPatch: settingsMerge.dynasty_best_ball', () => {
  it('turns best ball on with both keys, and off with both, before the draft', async () => {
    expect((await save(true)).status).toBe(200)
    expect(settingsInDb).toMatchObject({ best_ball: true, dynasty_best_ball: true, inviteCode: 'KEEP-ME' })
    expect(lineupSetsItself({ leagueType: 'dynasty', settings: settingsInDb })).toBe(true)

    expect((await save(false)).status).toBe(200)
    expect(settingsInDb).toMatchObject({ best_ball: false, dynasty_best_ball: false })
    expect(lineupSetsItself({ leagueType: 'dynasty', settings: settingsInDb })).toBe(false)
  })

  it('refuses once the draft has started', async () => {
    row.status = 'drafting'
    expect((await save(true)).status).toBe(400)
    expect(settingsInDb.dynasty_best_ball).toBeUndefined()
  })

  it('refuses a devy league, a redraft league and an imported league', async () => {
    for (const over of [{ leagueType: 'devy' }, { leagueType: 'redraft', isDynasty: false }, { platform: 'sleeper' }]) {
      Object.assign(row, { leagueType: 'dynasty', isDynasty: true, platform: 'manual' }, over)
      expect((await save(true)).status, JSON.stringify(over)).toBe(400)
    }
    expect(settingsInDb.dynasty_best_ball).toBeUndefined()
  })

  it('refuses anything but true or false', async () => {
    for (const bad of ['on', 1, null, {}]) expect((await save(bad)).status).toBe(400)
    expect(settingsInDb.dynasty_best_ball).toBeUndefined()
  })
})
