/**
 * 2026-11-30 (owner): a new DYNASTY league starts on the dynasty defaults in every sport.
 *  - 4 taxi spots on every roster, in all 7 sports (NHL and MLB included); the commissioner can change it.
 *  - NFL / NCAAF keep the deep dynasty build, with a Superflex slot ONLY when Superflex scoring is picked.
 *  - Waivers: FAAB $100 with a real waiver run in every sport, the same as redraft.
 * Driven through the real wizard body, the real validator, the real preset engine and the real creation
 * transaction (Prisma replaced by recording mocks), so no single resolver can pass on its own.
 * Measured before the fix: taxi NFL 5 / NCAAB 3 / NHL 0 / MLB 0, a Superflex slot on every NFL and NCAAF
 * league, and soccer created on FAAB with no waiver run day.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/components/i18n/LanguageProviderClient', () => ({ useLanguage: () => ({ t: (key: string) => key }) }))

import { DEFAULT_V2_STATE, type CreateLeagueV2State } from '@/lib/create-league-v2/state'
import { submitCreateLeagueV2 } from '@/lib/create-league-v2/submit'
import { freshCreateLeagueState, nextStateForLeagueType, nextStateForSport } from '@/components/create-league-v2/CreateLeagueWizard'
import { validateCreatePayload } from '@/lib/league-creation/canonical/validateCreateLeague'
import { runPresetEngine } from '@/lib/league-creation/preset-engine/runPresetEngine'
import { createCanonicalLeagueInTransaction } from '@/lib/league-creation/canonical/createCanonicalLeagueInTransaction'
import { getWaiverDefaults } from '@/lib/sport-defaults/SportDefaultsRegistry'

const SPORTS = ['NFL', 'NCAAF', 'NBA', 'MLB', 'NHL', 'NCAAB', 'SOCCER'] as const

function recordingTx() {
  const rec = () => vi.fn().mockResolvedValue({ id: 'x-1' })
  let n = 0
  const handler: ProxyHandler<Record<string, unknown>> = {
    get(target, model: string) {
      if (!(model in target)) {
        target[model] = {
          findUnique: vi.fn().mockResolvedValue(null), findFirst: vi.fn().mockResolvedValue(null),
          create: vi.fn().mockImplementation(async (args?: any) => ({ id: `${model}-${++n}`, token: 'JOIN1', platformUserId: args?.data?.platformUserId ?? `p-${n}` })),
          createMany: vi.fn().mockResolvedValue({ count: 0 }), update: rec(), upsert: rec(),
        }
      }
      return target[model]
    },
  }
  return new Proxy({ league: { findFirst: vi.fn().mockResolvedValue(null), create: vi.fn().mockResolvedValue({ id: 'league-1' }), update: rec() } } as Record<string, any>, handler) as any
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

async function createDynasty(sport: (typeof SPORTS)[number], patch: Partial<CreateLeagueV2State> = {}) {
  const fresh = freshCreateLeagueState(DEFAULT_V2_STATE)
  const withSport = { ...fresh, ...nextStateForSport(fresh, sport) }
  const dyn = { ...withSport, ...nextStateForLeagueType(withSport, 'dynasty'), leagueTypeTouched: true }
  await submitCreateLeagueV2({ ...dyn, name: 'Dynasty defaults', nameTouched: true, draftScheduleLater: true, ...patch } as CreateLeagueV2State)
  const body = bodies.at(-1)!
  const validated = validateCreatePayload(body)
  if (!validated.ok) throw new Error(`${sport}: ${validated.error} ${JSON.stringify(validated.errors)}`)
  const data = validated.data as any
  const engine = runPresetEngine({ concept: data.concept, sport: data.sport, teamCount: data.teamCount, draftType: data.draftType,
    scoringPreset: data.scoringPreset, leagueName: data.leagueName, commissionerId: 'u1', conceptSetup: data.conceptSetup ?? null })
  const tx = recordingTx()
  await createCanonicalLeagueInTransaction(tx, 'u1', data, engine)
  const settings = tx.league.create.mock.calls[0]![0].data.settings as Record<string, any>
  return { body, settings, dynastyConfig: tx.dynastyLeagueConfig.upsert.mock.calls[0]?.[0].create }
}

describe('a new dynasty league is created on the dynasty defaults', () => {
  it.each(SPORTS)('%s: 4 taxi spots, in the roster and in the dynasty config', async (sport) => {
    const { settings, dynastyConfig } = await createDynasty(sport)
    expect([settings.taxi_slots, settings.rosterSettings?.taxiSlots, dynastyConfig?.taxiSlots]).toEqual([4, 4, 4])
  })

  it.each(SPORTS)('%s: FAAB $100 with a waiver run', async (sport) => {
    const { settings } = await createDynasty(sport)
    const w = settings.waiverSettings
    expect([w.waiverType ?? w.waiver_type, w.faabBudget ?? w.FAAB_budget_default]).toEqual(['faab', 100])
    expect((w.processingDays ?? w.processing_days ?? []).length).toBeGreaterThan(0)
  })

  it.each(SPORTS)('%s: the dynasty waiver defaults are redraft’s', (sport) => {
    const d = getWaiverDefaults(sport as never, 'dynasty')
    const r = getWaiverDefaults(sport as never, 'redraft')
    expect([d.waiver_type, d.FAAB_budget_default, d.processing_days]).toEqual([r.waiver_type, r.FAAB_budget_default, r.processing_days])
  })

  it.each(['NFL', 'NCAAF'] as const)('%s: no Superflex slot by default', async (sport) => {
    const { settings } = await createDynasty(sport)
    expect(Object.keys(settings.starter_slots).filter((k) => /^(SF|SUPER_?FLEX)$/i.test(k))).toEqual([])
  })

  it('NFL: a Superflex slot when Superflex scoring is picked', async () => {
    const { settings } = await createDynasty('NFL', { scoringPresetId: 'fb_superflex' } as Partial<CreateLeagueV2State>)
    expect(settings.starter_slots.SUPERFLEX).toBe(1)
  })

  it('the commissioner’s taxi count wins (0 turns it off)', async () => {
    const fresh = freshCreateLeagueState(DEFAULT_V2_STATE)
    const mlb = { ...fresh, ...nextStateForSport(fresh, 'MLB') }
    const dyn = { ...mlb, ...nextStateForLeagueType(mlb, 'dynasty') }
    const { settings } = await createDynasty('MLB', { dynasty: { ...dyn.dynasty!, taxiSlotCount: 0 } } as Partial<CreateLeagueV2State>)
    expect(settings.taxi_slots).toBe(0)
  })
})
