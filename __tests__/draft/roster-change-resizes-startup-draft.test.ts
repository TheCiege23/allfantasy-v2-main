/**
 * A commissioner's roster edit before a dynasty startup draft re-runs the draft-length sync. Two things
 * were wrong there (dynasty simulation, 2026-11-08):
 *
 *   1. It counted taxi spots, so ONE more bench spot took a 12-team startup from 24 rounds to 35 — more
 *      players than the active roster holds, which then refuses every trade that adds a player. League
 *      creation already caps the startup at `computeStartupDraftCapacity` (#3390); this path did not.
 *   2. With that corrected it still did not resize: "unchanged" compared the computed rounds against the
 *      draft CONFIG, which falls back to the sport default (25) when nothing is stored, while the session
 *      itself still had 24.
 *
 * And a rookie draft's rounds are its own setting; a roster edit in the offseason must not resize it.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  slots: [] as Array<Record<string, unknown>>,
  league: { isDynasty: true, leagueVariant: null, leagueType: 'dynasty', settings: {} } as Record<string, unknown>,
  session: { id: 'ds', status: 'pre_draft', draftModeLabel: null as string | null, rounds: 24, devyConfig: null as unknown, c2cConfig: null as unknown },
  configRounds: 25,
  leagueSettingsRounds: null as number | null,
  updates: [] as unknown[],
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    league: { findUnique: vi.fn(async () => h.league), update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => Object.assign(h.league, data)) },
    draftSession: {
      findFirst: vi.fn(async () => h.session),
      update: vi.fn(async ({ data: { version: _version, ...data } }: { data: Record<string, unknown> }) => Object.assign(h.session, data)),
    },
    leagueSettings: { updateMany: vi.fn(async ({ data }: { data: { rounds: number } }) => { h.leagueSettingsRounds = data.rounds; return { count: 1 } }) },
    $transaction: vi.fn(async (writes: Promise<unknown>[]) => Promise.all(writes)),
  },
}))
vi.mock('@/lib/league/league-draft-template-payload', () => ({
  getLeagueDraftTemplatePayload: vi.fn(async () => ({ template: { slots: h.slots }, formatType: 'dynasty' })),
}))
vi.mock('@/lib/draft-defaults/DraftRoomConfigResolver', () => ({ getDraftConfigForLeague: vi.fn(async () => ({ rounds: h.configRounds })) }))
vi.mock('@/lib/draft-defaults/DraftVariantSettingsHub', () => ({
  updateDraftVariantSettings: vi.fn(async (_id: string, patch: unknown) => {
    h.updates.push(patch)
    h.session.rounds = (patch as { config: { rounds: number } }).config.rounds
  }),
}))

import { getComputedDraftRounds } from '@/lib/draft/computedDraftRounds'
import { syncDraftRoundsToRoster } from '@/lib/draft/syncDraftRoundsToRoster'

/** The NFL dynasty default the simulation used, with the commissioner's extra bench spot (15). */
function dynastyTemplate(bench: number) {
  h.slots = [
    { slotName: 'QB', starterCount: 1 },
    { slotName: 'RB', starterCount: 2 },
    { slotName: 'WR', starterCount: 3 },
    { slotName: 'TE', starterCount: 1 },
    { slotName: 'FLEX', starterCount: 2 },
    { slotName: 'SUPERFLEX', starterCount: 1 },
    { slotName: 'BN', benchCount: bench },
    { slotName: 'IR', reserveCount: 3 },
    { slotName: 'TAXI', taxiCount: 5 },
  ]
}

beforeEach(() => {
  h.updates = []
  h.league = { isDynasty: true, leagueVariant: null, leagueType: 'dynasty', settings: {} }
  h.session = { id: 'ds', status: 'pre_draft', draftModeLabel: null, rounds: 24, devyConfig: null, c2cConfig: null }
  h.leagueSettingsRounds = null
  h.configRounds = 25
})

describe('a roster edit before a dynasty startup draft', () => {
  it('sizes the startup to the active roster — starters + bench, not taxi or IR', async () => {
    dynastyTemplate(15)
    const computed = await getComputedDraftRounds('lg')
    expect(computed?.rounds).toBe(25)
  })

  it('resizes the session even when the draft config already reads the same number', async () => {
    dynastyTemplate(15)
    const result = await syncDraftRoundsToRoster('lg', { keepManualOverride: false })
    expect(result).toMatchObject({ synced: true, rounds: 25 })
    expect(h.session.rounds).toBe(25)
  })

  it('is unchanged only when the session already has the rounds', async () => {
    dynastyTemplate(15)
    h.session.rounds = 25
    expect(await syncDraftRoundsToRoster('lg', { keepManualOverride: false })).toEqual({ synced: false, reason: 'unchanged' })
    expect(h.updates).toEqual([])
  })
})

describe('a roster edit before a Devy or C2C startup', () => {
  /** 6 starters, the bench given, IL and taxi that no draft fills, and the college seats of the format. */
  const roster = (bench: number, college: Array<Record<string, unknown>>) => {
    h.slots = [
      { slotName: 'PG', starterCount: 1 }, { slotName: 'C', starterCount: 2 }, { slotName: 'UTIL', starterCount: 3 },
      { slotName: 'BN', benchCount: bench }, { slotName: 'IL', reserveCount: 3 }, { slotName: 'TAXI', taxiCount: 4 }, ...college,
    ]
  }
  const devySeats = (n: number) => [{ slotName: 'DEVY', devyCount: n }]
  const campus = (starters: number, bench: number) => [{ slotName: 'C2C_G', starterCount: starters }, { slotName: 'C2C_BN', benchCount: bench }]
  const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i)
  const on = (format: 'devy' | 'c2c', mode: 'separate' | 'merged', draft: { label: string | null; rounds: number; list: number[]; collegeRounds: number; status?: string; settings?: Record<string, unknown> }) => {
    const config = { enabled: true, adapterId: 'kept', [format === 'devy' ? 'devyRounds' : 'collegeRounds']: draft.list }
    h.league = { ...h.league, leagueType: format, settings: { draft_rounds: draft.rounds, startupCollegeDraft: { mode, format, collegeRounds: draft.collegeRounds, status: draft.status ?? 'pending' }, ...draft.settings } }
    h.session = { id: 'ds', status: 'pre_draft', draftModeLabel: draft.label, rounds: draft.rounds, devyConfig: format === 'devy' ? config : null, c2cConfig: format === 'c2c' ? config : null }
  }
  const saved = () => h.league.settings as { draft_rounds: number; startupCollegeDraft: { collegeRounds: number } }
  const sync = (keepManualOverride = false) => syncDraftRoundsToRoster('lg', { keepManualOverride })

  it('two drafts: the pro spots size the pro draft, the college seats the draft that waits for it', async () => {
    for (const [format, college] of [['devy', devySeats(7)], ['c2c', campus(3, 4)]] as const) {
      roster(5, college)
      on(format, 'separate', { label: 'startup_pro', rounds: 9, list: [], collegeRounds: 5 })
      expect(await sync()).toMatchObject({ synced: true, rounds: 11 })
      expect(h.session).toMatchObject({ rounds: 11, draftModeLabel: 'startup_pro' })
      expect((h.session.devyConfig as { devyRounds: number[] } | null)?.devyRounds ?? (h.session.c2cConfig as { collegeRounds: number[] }).collegeRounds).toEqual([])
      expect(saved()).toMatchObject({ draft_rounds: 11, startupCollegeDraft: { collegeRounds: 7 } })
      expect(h.leagueSettingsRounds).toBe(11)
      expect(await getComputedDraftRounds('lg')).toMatchObject({ rounds: 11 })
      expect(await sync()).toEqual({ synced: false, reason: 'unchanged' })
    }
  })

  it('a new college seat reaches the college draft, though the pro draft does not change', async () => {
    roster(5, devySeats(6))
    on('devy', 'separate', { label: 'startup_pro', rounds: 11, list: [], collegeRounds: 5 })
    expect(await sync()).toMatchObject({ synced: true, rounds: 11 })
    expect(saved().startupCollegeDraft.collegeRounds).toBe(6)
  })

  it('one merged draft: the pro spots plus the college seats, college rounds last', async () => {
    roster(5, campus(3, 4))
    on('c2c', 'merged', { label: null, rounds: 13, list: [12, 13], collegeRounds: 2, status: 'open' })
    expect(await sync()).toMatchObject({ synced: true, rounds: 18 })
    expect(h.session).toMatchObject({ rounds: 18, draftModeLabel: null, c2cConfig: { adapterId: 'kept', collegeRounds: range(12, 18) } })
    expect(await getComputedDraftRounds('lg')).toMatchObject({ rounds: 18 })
  })

  it('the college draft that has opened but not started follows its own seats', async () => {
    roster(9, devySeats(8))
    on('devy', 'separate', { label: 'college', rounds: 5, list: range(1, 5), collegeRounds: 5, status: 'open' })
    expect(await sync()).toMatchObject({ synced: true, rounds: 8 })
    expect(h.session).toMatchObject({ draftModeLabel: 'college', rounds: 8, devyConfig: { devyRounds: range(1, 8) } })
    expect(await getComputedDraftRounds('lg')).toMatchObject({ rounds: 8 })
  })

  it("an AF Commissioner's own pro length stands, and the college draft still follows the roster", async () => {
    roster(5, devySeats(7))
    on('devy', 'separate', { label: 'startup_pro', rounds: 9, list: [], collegeRounds: 5, settings: { draft_rounds_manual: true } })
    expect(await sync(true)).toEqual({ synced: false, reason: 'manual_override' })
    expect(h.session.rounds).toBe(9)
    expect(saved()).toMatchObject({ draft_rounds: 9, startupCollegeDraft: { collegeRounds: 7 } })
  })

  it('never touches a startup draft that has started', async () => {
    roster(5, devySeats(7))
    on('devy', 'separate', { label: 'startup_pro', rounds: 9, list: [], collegeRounds: 5 })
    h.session.status = 'in_progress'
    expect(await sync()).toEqual({ synced: false, reason: 'draft_started' })
    expect(saved()).toMatchObject({ draft_rounds: 9, startupCollegeDraft: { collegeRounds: 5 } })
  })
})

describe('a roster edit in the offseason', () => {
  it('leaves a pre-draft ROOKIE draft at its own rounds', async () => {
    dynastyTemplate(15)
    h.session = { ...h.session, draftModeLabel: 'rookie', rounds: 4 }
    expect(await syncDraftRoundsToRoster('lg', { keepManualOverride: false })).toEqual({ synced: false, reason: 'not_startup_draft' })
    expect(h.session.rounds).toBe(4)
  })
})
