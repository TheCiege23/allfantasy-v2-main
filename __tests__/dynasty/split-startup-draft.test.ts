/**
 * Owner 2026-11-30: a new dynasty league can draft rookies and veterans together (default), or the
 * commissioner can split the startup into a veterans draft first, then a rookie draft in the reverse order.
 * Before this, nothing created a second startup draft for plain dynasty (only Devy / C2C had one).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/components/i18n/LanguageProviderClient', () => ({ useLanguage: () => ({ t: (key: string) => key }) }))

import { DEFAULT_V2_STATE, type CreateLeagueV2State } from '@/lib/create-league-v2/state'
import { submitCreateLeagueV2 } from '@/lib/create-league-v2/submit'
import { freshCreateLeagueState, nextStateForLeagueType, nextStateForSport } from '@/components/create-league-v2/CreateLeagueWizard'
import { validateCreatePayload } from '@/lib/league-creation/canonical/validateCreateLeague'
import { runPresetEngine } from '@/lib/league-creation/preset-engine/runPresetEngine'
import { createCanonicalLeagueInTransaction } from '@/lib/league-creation/canonical/createCanonicalLeagueInTransaction'
import {
  openStartupRookieDraftInTransaction,
  planSplitStartup,
  reversedSlotOrder,
  STARTUP_ROOKIE_DRAFT_SETTINGS_KEY,
} from '@/lib/draft-defaults/startupRookieDraft'

function recordingTx() {
  let n = 0
  const handler: ProxyHandler<Record<string, unknown>> = {
    get(target, model: string) {
      if (!(model in target)) {
        target[model] = {
          findUnique: vi.fn().mockResolvedValue(null), findFirst: vi.fn().mockResolvedValue(null),
          create: vi.fn().mockImplementation(async (args?: any) => ({ id: `${model}-${++n}`, token: 'JOIN1', platformUserId: args?.data?.platformUserId ?? `p-${n}` })),
          createMany: vi.fn().mockResolvedValue({ count: 0 }), update: vi.fn().mockResolvedValue({}), upsert: vi.fn().mockResolvedValue({}),
        }
      }
      return target[model]
    },
  }
  return new Proxy({ league: { findFirst: vi.fn().mockResolvedValue(null), create: vi.fn().mockResolvedValue({ id: 'league-1' }), update: vi.fn().mockResolvedValue({}) } } as Record<string, any>, handler) as any
}

let bodies: Record<string, unknown>[] = []
beforeEach(() => {
  bodies = []
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>)
    return { ok: true, json: async () => ({ success: true, league: { id: 'l1' }, homepageUrl: '/league/l1' }) } as Response
  }))
})
afterEach(() => { vi.unstubAllGlobals() })

async function create(sport: string, split: boolean) {
  const fresh = freshCreateLeagueState(DEFAULT_V2_STATE)
  const withSport = { ...fresh, ...nextStateForSport(fresh, sport as never) }
  const dyn = { ...withSport, ...nextStateForLeagueType(withSport, 'dynasty'), leagueTypeTouched: true }
  await submitCreateLeagueV2({
    ...dyn, name: 'Split test', nameTouched: true, draftScheduleLater: true,
    dynasty: { ...dyn.dynasty!, splitStartupDraft: split },
  } as CreateLeagueV2State)
  const body = bodies.at(-1)!
  const validated = validateCreatePayload(body)
  if (!validated.ok) throw new Error(validated.error)
  const data = validated.data as any
  const engine = runPresetEngine({ concept: data.concept, sport: data.sport, teamCount: data.teamCount, draftType: data.draftType,
    scoringPreset: data.scoringPreset, leagueName: data.leagueName, commissionerId: 'u1', conceptSetup: data.conceptSetup ?? null })
  const tx = recordingTx()
  await createCanonicalLeagueInTransaction(tx, 'u1', data, engine)
  const session = tx.draftSession.create.mock.calls[0]![0].data
  const settingsWrites = tx.league.update.mock.calls.map((c: any) => c[0].data.settings).filter(Boolean)
  return { body, session, splitState: settingsWrites.map((s: any) => s[STARTUP_ROOKIE_DRAFT_SETTINGS_KEY]).find(Boolean) }
}

describe('a new dynasty league: one startup draft, or veterans then rookies', () => {
  it.each(['NFL', 'NBA', 'MLB', 'NHL', 'NCAAF', 'NCAAB', 'SOCCER'])('%s: split → a veterans-only first draft, rookie rounds held back', async (sport) => {
    const { body, session, splitState } = await create(sport, true)
    const setup = body.conceptSetup as Record<string, number | boolean>
    expect(setup.splitStartupDraft).toBe(true)
    expect(session).toMatchObject({ draftModeLabel: 'startup_veteran', playerPool: 'veterans_only' })
    expect(session.rounds).toBe(Math.max(1, Number(setup.startupRosterDepth) - Number(setup.rookieDraftRounds)))
    expect(splitState).toEqual({ mode: 'split', rookieRounds: setup.rookieDraftRounds, status: 'pending' })
  })

  it('CONTROL: not split → one draft of every player, as before', async () => {
    const { body, session, splitState } = await create('NFL', false)
    expect((body.conceptSetup as Record<string, unknown>).splitStartupDraft).toBeUndefined()
    expect(session.draftModeLabel).toBeUndefined()
    expect(session.playerPool).toBeUndefined()
    expect(splitState).toBeUndefined()
  })
})

describe('the rookie draft opens when the veteran draft ends', () => {
  const completed = {
    id: 's1', draftModeLabel: 'startup_veteran', draftType: 'snake', teamCount: 3, timerSeconds: 60, sportType: 'NFL',
    cpuAutoPick: true, aiAutoPick: false,
    slotOrder: [{ slot: 1, rosterId: 'A', displayName: 'A' }, { slot: 2, rosterId: 'B', displayName: 'B' }, { slot: 3, rosterId: 'C', displayName: 'C' }],
  }
  const tx = (settings: unknown, existing = 0) => ({
    league: { findUnique: vi.fn(async () => ({ settings })), update: vi.fn(async () => ({})) },
    draftSession: { count: vi.fn(async () => existing), create: vi.fn(async () => ({ id: 'rookie-1' })) },
  })

  it('creates a rookies-only draft in the reverse order and marks the plan open', async () => {
    const t = tx({ other: 1, [STARTUP_ROOKIE_DRAFT_SETTINGS_KEY]: { mode: 'split', rookieRounds: 4, status: 'pending' } })
    expect(await openStartupRookieDraftInTransaction(t, 'L1', completed)).toBe('rookie-1')
    expect(t.draftSession.create.mock.calls[0]![0].data).toMatchObject({
      draftModeLabel: 'rookie', playerPool: 'rookies_only', rounds: 4, status: 'pre_draft', draftType: 'snake',
      slotOrder: [{ slot: 1, rosterId: 'C' }, { slot: 2, rosterId: 'B' }, { slot: 3, rosterId: 'A' }],
    })
    expect(t.league.update.mock.calls[0]![0].data.settings).toMatchObject({ other: 1, [STARTUP_ROOKIE_DRAFT_SETTINGS_KEY]: { status: 'open' } })
  })

  it('does nothing for any other draft, an opened plan, or a rookie draft that already exists', async () => {
    const plan = { [STARTUP_ROOKIE_DRAFT_SETTINGS_KEY]: { mode: 'split', rookieRounds: 4, status: 'pending' } }
    expect(await openStartupRookieDraftInTransaction(tx(plan), 'L1', { ...completed, draftModeLabel: null })).toBeNull()
    expect(await openStartupRookieDraftInTransaction(tx({ [STARTUP_ROOKIE_DRAFT_SETTINGS_KEY]: { mode: 'split', rookieRounds: 4, status: 'open' } }), 'L1', completed)).toBeNull()
    expect(await openStartupRookieDraftInTransaction(tx(plan, 1), 'L1', completed)).toBeNull()
    expect(await openStartupRookieDraftInTransaction(tx({}), 'L1', completed)).toBeNull()
  })

  it('an auction veteran draft is followed by a linear rookie draft', async () => {
    const t = tx({ [STARTUP_ROOKIE_DRAFT_SETTINGS_KEY]: { mode: 'split', rookieRounds: 3, status: 'pending' } })
    await openStartupRookieDraftInTransaction(t, 'L1', { ...completed, draftType: 'auction' })
    expect(t.draftSession.create.mock.calls[0]![0].data.draftType).toBe('linear')
  })

  it('plans and orders', () => {
    expect(planSplitStartup({ startupRounds: 24, rookieRounds: 4 }).veteranRounds).toBe(20)
    expect(planSplitStartup({ startupRounds: 3, rookieRounds: 4 }).veteranRounds).toBe(1)
    expect(reversedSlotOrder(null)).toEqual([])
  })
})
