/**
 * A Guilly league in all seven sports, with every redraft draft type except linear (owner, 2026-12-02: "make
 * sure this works for all 7 sports"; "they share all the same draft types except linear as redraft").
 *
 * Before: NCAAF, NCAAB and SOCCER were refused at create ("Selected sport is not available for this concept")
 * although the weekly finalizer runs all three; linear was offered at create and again on the settings tab;
 * offline was accepted by the server but missing from the wizard; and a soccer schedule could not name a week
 * after 30 of its 38.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/prisma', () => ({ prisma: {} }))

import {
  getAllowedScoringPresetsFromCatalog,
  getAllowedSportsFromCatalog,
  getFallbackLeagueCreateOptionsCatalog,
  isAllowedDraftTypeFromCatalog,
} from '@/lib/league-creation/options-catalog'
import { validateCreatePayload } from '@/lib/league-creation/canonical/validateCreateLeague'
import { createCanonicalLeagueInTransaction } from '@/lib/league-creation/canonical/createCanonicalLeagueInTransaction'
import { runPresetEngine } from '@/lib/league-creation/preset-engine/runPresetEngine'
import { getDraftTypeOptions } from '@/lib/create-league-v2/rules-engine'
import { getSettingsTabDraftTypesForFormat, isDraftTypeAllowedOnSettingsTab } from '@/lib/draft-types/draftTypeRegistry'
import { normalizeAdvanced } from '@/lib/guillotine/chopSchedule'

type Obj = Record<string, any>
const SPORTS = ['NFL', 'NCAAF', 'NBA', 'NCAAB', 'MLB', 'NHL', 'SOCCER'] as const
const catalog = getFallbackLeagueCreateOptionsCatalog()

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
    roster: { create: vi.fn().mockImplementation(async (args?: Obj) => ({ id: `roster-${++n}`, platformUserId: args?.data?.platformUserId ?? `p-${n}` })) },
    leagueTeam: { create: vi.fn().mockImplementation(async () => ({ id: `team-${++n}` })) },
    redraftLeagueMember: { create: ok('m') },
    leagueEntrySlot: { createMany: vi.fn().mockResolvedValue({ count: 0 }) },
    draftSession: { create: ok('ds') },
    leagueInvite: { create: vi.fn().mockResolvedValue({ id: 'inv', token: 'T' }) },
    findLeagueListing: { upsert: ok('fl') },
  }
}

const presetFor = (sport: string) => getAllowedScoringPresetsFromCatalog(catalog, 'guillotine', sport as never)[0]!

describe('a Guilly league can be created in all seven sports', () => {
  it.each(SPORTS)('%s: the catalog allows it, with a scoring preset', (sport) => {
    expect(getAllowedSportsFromCatalog(catalog, 'guillotine')).toContain(sport)
    expect(presetFor(sport)).toBeTruthy()
  })

  it.each(SPORTS)('%s: the payload validates and creation writes a chop schedule to the end of the season', async (sport) => {
    const body = { concept: 'guillotine', sport, teamCount: 8, draftType: 'snake', scoringPreset: presetFor(sport), leagueName: 'Guilly', language: 'en', tradeReviewMode: 'commissioner', ...(sport === 'SOCCER' ? { soccerPipeline: 'euro' } : {}) } as any
    const v = validateCreatePayload(body)
    expect(v.ok, v.ok ? undefined : v.error).toBe(true)
    const tx = buildTx()
    await createCanonicalLeagueInTransaction(tx as any, 'u1', body, runPresetEngine({ ...body, commissionerId: 'u1' }))
    expect(tx.guillotineLeagueConfig.upsert).toHaveBeenCalledTimes(1)
    const cfg = tx.guillotineLeagueConfig.upsert.mock.calls[0][0].create as Obj
    const seasonEnd: Record<string, number> = { NFL: 18, NCAAF: 14, NBA: 24, NCAAB: 20, MLB: 26, NHL: 24, SOCCER: 38 }
    expect(cfg.eliminationEndWeek).toBe(seasonEnd[sport])
    expect(tx.leagueWaiverSettings.create.mock.calls[0][0].data.waiverType).toBe('faab')
  })
})

describe('Guilly draft types: every redraft type except linear', () => {
  it.each(SPORTS)('%s wizard: snake, auction, offline and auto, never linear', (sport) => {
    const ids = getDraftTypeOptions('guillotine', sport).map((o) => o.id)
    expect(ids).not.toContain('linear')
    expect(ids).toEqual(expect.arrayContaining(['snake', 'auction', 'offline', 'auto']))
  })

  it('the create API refuses linear for Guilly and still accepts it for redraft', () => {
    expect(isAllowedDraftTypeFromCatalog(catalog, 'guillotine', 'linear')).toBe(false)
    for (const t of ['snake', 'auction', 'offline', 'auto']) expect(isAllowedDraftTypeFromCatalog(catalog, 'guillotine', t)).toBe(true)
    expect(isAllowedDraftTypeFromCatalog(catalog, 'redraft', 'linear')).toBe(true)
  })

  it('the settings tab does not bring linear back for Guilly', () => {
    expect(getSettingsTabDraftTypesForFormat('guillotine')).not.toContain('linear')
    expect(isDraftTypeAllowedOnSettingsTab('guillotine', 'linear')).toBe(false)
    expect(isDraftTypeAllowedOnSettingsTab('guillotine', 'auction')).toBe(true)
    expect(isDraftTypeAllowedOnSettingsTab('redraft', 'linear')).toBe(true)
  })
})

describe('a soccer Guilly can schedule its whole 38-week season', () => {
  it('a double chop in week 38 is kept', () => {
    const out = normalizeAdvanced({ steps: [], overrides: { 38: 2 }, immunity: 'off', faab: { mode: 'unchanged', amount: 0 } })
    expect(out.ok && out.value.overrides[38]).toBe(2)
  })
})
