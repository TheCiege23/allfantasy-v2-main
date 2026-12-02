/**
 * A NEW MLB Guilly league starts on two-week periods and roto chops (lib/guillotine/sportCreationDefaults.ts) —
 * only when the creator did not choose otherwise. Through the real validate + create transaction, from both the
 * wizard's body and a bare canonical body.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ prisma: { league: { findUnique: vi.fn(), create: vi.fn() } } }))
vi.mock('@/lib/prisma', () => ({ prisma: m.prisma }))

import { validateCreatePayload } from '@/lib/league-creation/canonical/validateCreateLeague'
import { createCanonicalLeagueInTransaction } from '@/lib/league-creation/canonical/createCanonicalLeagueInTransaction'
import { runPresetEngine } from '@/lib/league-creation/preset-engine/runPresetEngine'
import { submitCreateLeagueV2 } from '@/lib/create-league-v2/submit'
import { DEFAULT_V2_STATE, type CreateLeagueV2State } from '@/lib/create-league-v2/state'
import { resolveValidScoringPresetIdForSelection } from '@/lib/create-league-v2/rules-engine'
import { guillotineCreationDefaults, guillotineWizardTicks } from '@/lib/guillotine/sportCreationDefaults'

type Obj = Record<string, any>

function buildTx() {
  let n = 0
  const ok = (id: string) => vi.fn().mockResolvedValue({ id })
  return {
    userProfile: { findUnique: vi.fn().mockResolvedValue({ displayName: 'C', xpLevel: 1, legacyCareerLevel: null }) },
    appUser: { findUnique: vi.fn().mockResolvedValue({ username: 'c', email: 'c@test.local' }) },
    league: { findFirst: vi.fn().mockResolvedValue(null), create: ok('league-1'), update: ok('league-1') },
    leagueSettings: { create: ok('ls') },
    leagueWaiverSettings: { create: ok('lws') },
    scoringSettingsSnapshot: { create: ok('ss') },
    guillotineLeagueConfig: { upsert: ok('g') },
    idpLeagueConfig: { upsert: ok('i') },
    dynastyLeagueConfig: { upsert: ok('d') },
    devyLeagueConfig: { upsert: ok('dv') },
    c2CLeagueConfig: { upsert: ok('c') },
    redraftLeagueExtendedSettings: { create: ok('e') },
    redraftLeagueDraftProfile: { create: ok('dp') },
    redraftLeagueHomepageState: { create: ok('h') },
    redraftLeagueSportIntegration: { create: ok('si') },
    redraftLeagueChatRoom: { create: ok('chat') },
    bestBallContest: { create: ok('bbc') },
    roster: { create: vi.fn().mockImplementation(async (args?: Obj) => ({ id: `roster-${++n}`, platformUserId: args?.data?.platformUserId ?? `p-${n}` })) },
    leagueTeam: { create: vi.fn().mockImplementation(async () => ({ id: `team-${++n}` })) },
    redraftLeagueMember: { create: ok('m') },
    leagueEntrySlot: { createMany: vi.fn().mockResolvedValue({ count: 0 }) },
    draftSession: { create: ok('ds') },
    leagueInvite: { create: vi.fn().mockResolvedValue({ id: 'inv', token: 'T' }) },
    findLeagueListing: { upsert: ok('fl') },
  }
}

async function settingsFor(raw: unknown): Promise<Obj> {
  const validated = validateCreatePayload(raw)
  if (!validated.ok) throw new Error(`refused: ${validated.error}`)
  const tx = buildTx()
  await createCanonicalLeagueInTransaction(tx as any, 'u1', validated.data as any, runPresetEngine({ ...(validated.data as any), commissionerId: 'u1' }))
  return tx.league.create.mock.calls[0][0].data.settings as Obj
}

const body = (sport: string, scoringPreset: string, conceptSetup?: Obj) => ({
  teamCount: 10, draftType: 'snake', leagueName: 'Chop Night', concept: 'guillotine', sport, scoringPreset, ...(conceptSetup ? { conceptSetup } : {}),
})

async function wizardBody(patch: Partial<CreateLeagueV2State>): Promise<Obj> {
  let sent: Obj | null = null
  vi.stubGlobal('fetch', vi.fn(async (_u: string, init?: RequestInit) => {
    sent = JSON.parse(String(init?.body ?? '{}'))
    return { ok: true, json: async () => ({ success: true, league: { id: 'l1' }, homepageUrl: '/league/l1' }) } as Response
  }))
  const sport = patch.sport ?? 'MLB'
  await submitCreateLeagueV2({
    ...DEFAULT_V2_STATE, sport, teamCount: 10, name: 'Chop Night', draftType: 'snake', draftScheduleLater: true, leagueType: 'guillotine', leagueTypeTouched: true,
    scoringPresetId: resolveValidScoringPresetIdForSelection('', { leagueType: 'guillotine', sport, idpSelected: false }),
    ...patch,
  } as CreateLeagueV2State)
  vi.unstubAllGlobals()
  expect(sent).not.toBeNull()
  return sent!
}

afterEach(() => vi.unstubAllGlobals())

describe('the rule', () => {
  it('MLB: two weeks and roto when nothing was chosen; an explicit choice wins', () => {
    expect(guillotineCreationDefaults('MLB', {})).toEqual({ periodWeeks: 2, chopScoring: 'roto' })
    expect(guillotineCreationDefaults('MLB', { guillotinePeriodWeeks: 1, guillotineChopScoring: 'points' })).toEqual({ periodWeeks: 1, chopScoring: 'points' })
  })
  it('[control] every other sport keeps one week and points', () => {
    for (const sport of ['NFL', 'NBA', 'NHL', 'NCAAF']) expect(guillotineCreationDefaults(sport, {})).toEqual({ periodWeeks: 1, chopScoring: 'points' })
  })
  it('the wizard ticks both boxes for MLB until the creator unticks them', () => {
    expect(guillotineWizardTicks('MLB', {})).toEqual({ periodWeeks: 2, twoWeekPeriods: true, rotoChops: true, rotoOffered: true })
    expect(guillotineWizardTicks('MLB', { guillotineRotoChops: false })).toMatchObject({ rotoChops: false })
    expect(guillotineWizardTicks('NFL', {})).toEqual({ periodWeeks: 1, twoWeekPeriods: false, rotoChops: false, rotoOffered: false })
  })

  it('a three- or four-week choice is kept, on MLB and everywhere else (1-4 weeks, 2026-12-02)', () => {
    expect(guillotineCreationDefaults('MLB', { guillotinePeriodWeeks: 3 })).toMatchObject({ periodWeeks: 3 })
    expect(guillotineCreationDefaults('NFL', { guillotinePeriodWeeks: 4 })).toMatchObject({ periodWeeks: 4 })
    expect(guillotineCreationDefaults('NFL', { guillotinePeriodWeeks: 5 })).toMatchObject({ periodWeeks: 1 })
    expect(guillotineWizardTicks('MLB', { guillotinePeriodWeeks: 4 })).toMatchObject({ periodWeeks: 4, twoWeekPeriods: false })
  })
})

describe('🛑 through the real create transaction', () => {
  it('a bare MLB Guilly body is created on two-week periods with roto chops', async () => {
    const s = await settingsFor(body('MLB', 'mlb_points'))
    expect(s.guillotine_period_weeks).toBe(2)
    expect(s.guillotine_chop_scoring).toBe('roto')
  })

  it('the creator opting out is respected', async () => {
    const s = await settingsFor(body('MLB', 'mlb_points', { guillotinePeriodWeeks: 1, guillotineChopScoring: 'points' }))
    expect(s.guillotine_period_weeks).toBeUndefined()
    expect(s.guillotine_chop_scoring).toBeUndefined()
  })

  it('[control] an NFL Guilly league is unchanged', async () => {
    const s = await settingsFor(body('NFL', 'fb_ppr'))
    expect(s.guillotine_period_weeks).toBeUndefined()
    expect(s.guillotine_chop_scoring).toBeUndefined()
  })

  it('roto chops are refused where the sport has no categories', () => {
    const r = validateCreatePayload(body('NFL', 'fb_ppr', { guillotineChopScoring: 'roto' }))
    expect(r.ok).toBe(false)
    expect(JSON.stringify(r)).toContain('conceptSetup.guillotineChopScoring')
  })

  it('the wizard, untouched and then unticked, round-trips to the same settings', async () => {
    const def = await settingsFor(await wizardBody({}))
    expect([def.guillotine_period_weeks, def.guillotine_chop_scoring]).toEqual([2, 'roto'])
    const out = await settingsFor(await wizardBody({ guillotineTwoWeekPeriods: false, guillotineRotoChops: false }))
    expect([out.guillotine_period_weeks, out.guillotine_chop_scoring]).toEqual([undefined, undefined])
  })
})
