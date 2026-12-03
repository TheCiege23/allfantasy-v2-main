/**
 * Creating a Wipeout Guilly league (lib/guillotine/wipeout.ts): the wizard sends it, the server checks it, and the
 * league is created with the mode stored and waivers running every day.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/prisma', () => ({ prisma: {} }))

import { createCanonicalLeagueInTransaction } from '@/lib/league-creation/canonical/createCanonicalLeagueInTransaction'
import { runPresetEngine } from '@/lib/league-creation/preset-engine/runPresetEngine'
import { validateCreatePayload } from '@/lib/league-creation/canonical/validateCreateLeague'
import { DEFAULT_V2_STATE, type CreateLeagueV2State } from '@/lib/create-league-v2/state'
import { submitCreateLeagueV2 } from '@/lib/create-league-v2/submit'
import { resolveValidScoringPresetIdForSelection } from '@/lib/create-league-v2/rules-engine'

type Obj = Record<string, any>
function buildTx() {
  let n = 0
  const ok = (id: string) => vi.fn().mockResolvedValue({ id })
  return {
    userProfile: { findUnique: vi.fn().mockResolvedValue({ displayName: 'C', xpLevel: 1, legacyCareerLevel: null }) },
    appUser: { findUnique: vi.fn().mockResolvedValue({ username: 'c', email: 'c@test.local' }) },
    league: { findFirst: vi.fn().mockResolvedValue(null), create: ok('league-1'), update: ok('league-1') },
    leagueSettings: { create: ok('ls') }, leagueWaiverSettings: { create: ok('lws') }, scoringSettingsSnapshot: { create: ok('ss') },
    guillotineLeagueConfig: { upsert: ok('g') }, idpLeagueConfig: { upsert: ok('i') }, dynastyLeagueConfig: { upsert: ok('d') },
    devyLeagueConfig: { upsert: ok('dv') }, c2CLeagueConfig: { upsert: ok('c') }, redraftLeagueExtendedSettings: { create: ok('e') },
    redraftLeagueDraftProfile: { create: ok('dp') }, redraftLeagueHomepageState: { create: ok('h') }, redraftLeagueSportIntegration: { create: ok('si') },
    redraftLeagueChatRoom: { create: ok('chat') },
    roster: { create: vi.fn().mockImplementation(async (args?: Obj) => ({ id: `roster-${++n}`, platformUserId: args?.data?.platformUserId ?? `p-${n}` })) },
    leagueTeam: { create: vi.fn().mockImplementation(async () => ({ id: `team-${++n}` })) },
    redraftLeagueMember: { create: ok('m') }, leagueEntrySlot: { createMany: vi.fn().mockResolvedValue({ count: 0 }) },
    draftSession: { create: ok('ds') }, leagueInvite: { create: vi.fn().mockResolvedValue({ id: 'inv', token: 'T' }) }, findLeagueListing: { upsert: ok('fl') },
  }
}

const body = (conceptSetup: Obj, over: Obj = {}) =>
  ({ concept: 'guillotine', sport: 'NFL', teamCount: 10, draftType: 'snake', scoringPreset: 'ppr', leagueName: 'W', language: 'en', tradeReviewMode: 'commissioner', conceptSetup, ...over }) as any

async function create(b: Obj) {
  const tx = buildTx()
  await createCanonicalLeagueInTransaction(tx as any, 'u1', b as any, runPresetEngine({ ...b, commissionerId: 'u1' } as any))
  return tx
}

describe('creating a Wipeout league', () => {
  it('🛑 stores the mode and runs waivers every day, even in a one-day sport', async () => {
    const tx = await create(body({ guillotineMode: 'wipeout' }))
    expect(tx.league.create.mock.calls[0][0].data.settings.guillotine_mode).toBe('wipeout')
    expect(tx.leagueWaiverSettings.create.mock.calls[0][0].data.processingDays).toEqual([0, 1, 2, 3, 4, 5, 6])
  })

  it('[control] an ordinary Guilly league stores no mode and keeps its sport’s waiver days', async () => {
    const tx = await create(body({}))
    expect(tx.league.create.mock.calls[0][0].data.settings).not.toHaveProperty('guillotine_mode')
    expect(tx.leagueWaiverSettings.create.mock.calls[0][0].data.processingDays).not.toEqual([0, 1, 2, 3, 4, 5, 6])
  })

  it('the server refuses it outside Guilly, and refuses a name that is neither', () => {
    const v = (conceptSetup: Obj, over: Obj = {}) => validateCreatePayload({ ...body(conceptSetup, over), commissionerId: 'u1' } as any)
    expect(v({ guillotineMode: 'wipeout' }, { concept: 'redraft' })).toMatchObject({ ok: false, status: 400, error: 'Wipeout is a Guilly league format.' })
    expect(v({ guillotineMode: 'nope' })).toMatchObject({ ok: false, status: 400, error: 'A Guilly league chops teams or wipes rosters.' })
  })
})

describe('the wizard', () => {
  async function submitted(state: CreateLeagueV2State) {
    const bodies: Record<string, unknown>[] = []
    vi.stubGlobal('fetch', vi.fn(async (_u: string, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>)
      return { ok: true, json: async () => ({ success: true, league: { id: 'l1' }, homepageUrl: '/league/l1' }) } as Response
    }))
    try {
      await submitCreateLeagueV2(state)
    } finally {
      vi.unstubAllGlobals()
    }
    expect(bodies).toHaveLength(1)
    return (bodies[0]?.conceptSetup ?? {}) as Record<string, unknown>
  }
  const state = (patch: Partial<CreateLeagueV2State>): CreateLeagueV2State => ({
    ...DEFAULT_V2_STATE,
    sport: 'NBA',
    teamCount: 10,
    name: 'Wipeout',
    draftType: 'snake',
    draftScheduleLater: true,
    scoringPresetId: resolveValidScoringPresetIdForSelection('', { leagueType: patch.leagueType ?? 'guillotine', sport: 'NBA', idpSelected: false }),
    leagueType: 'guillotine',
    ...patch,
  })

  it('sends Wipeout only when chosen, and only for Guilly', async () => {
    expect((await submitted(state({ guillotineMode: 'wipeout' }))).guillotineMode).toBe('wipeout')
    expect(await submitted(state({ guillotineMode: 'chop' }))).not.toHaveProperty('guillotineMode')
    expect(await submitted(state({ leagueType: 'redraft', guillotineMode: 'wipeout' }))).not.toHaveProperty('guillotineMode')
  })
})
