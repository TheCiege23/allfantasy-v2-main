/**
 * League creation for Devy and C2C: two startup drafts by default, one when merged
 * (lib/draft-defaults/startupCollegeDraft.ts). Same transaction harness as playoff-start-week-column-json.test.ts.
 */
import { describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  prisma: {
    league: { findUnique: vi.fn(), create: vi.fn() },
    survivorExileLeague: { findUnique: vi.fn(), create: vi.fn() },
  },
  survivorConfig: vi.fn(),
}))
vi.mock('@/lib/prisma', () => ({ prisma: m.prisma }))
vi.mock('@/lib/survivor/SurvivorLeagueConfig', () => ({ getSurvivorConfig: m.survivorConfig }))
vi.mock('@/lib/survivor/SurvivorAuditLog', () => ({ appendSurvivorAudit: vi.fn() }))

import { createCanonicalLeagueInTransaction } from '@/lib/league-creation/canonical/createCanonicalLeagueInTransaction'
import { runPresetEngine } from '@/lib/league-creation/preset-engine/runPresetEngine'
import { newLeagueRosterSlots } from '@/lib/bestball/poolCapacity'
import { startupDraftSeatsFromSlotMap } from '@/lib/draft/draftSettingsPolicy'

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
    roster: {
      create: vi.fn().mockImplementation(async (args?: Obj) => {
        n += 1
        return { id: `roster-${n}`, platformUserId: args?.data?.platformUserId ?? `p-${n}` }
      }),
    },
    leagueTeam: { create: vi.fn().mockImplementation(async () => ({ id: `team-${++n}` })) },
    redraftLeagueMember: { create: ok('m') },
    leagueEntrySlot: { createMany: vi.fn().mockResolvedValue({ count: 0 }) },
    draftSession: { create: ok('ds') },
    leagueInvite: { create: vi.fn().mockResolvedValue({ id: 'inv', token: 'T' }) },
    findLeagueListing: { upsert: ok('fl') },
  }
}


const PRESET: Record<string, string> = { NFL: 'fb_half_ppr', NBA: 'nba_points', NCAAF: 'ncaaf_half_ppr', NCAAB: 'ncaab_points' }

async function create(concept: string, sport: string, conceptSetup: Obj = {}) {
  const tx = buildTx()
  const body = {
    concept, sport, teamCount: 12, draftType: 'snake', scoringPreset: PRESET[sport],
    leagueName: 'Startup drafts', language: 'en', tradeReviewMode: 'commissioner', conceptSetup,
  } as any
  await createCanonicalLeagueInTransaction(tx as any, 'u1', body, runPresetEngine({ ...body, commissionerId: 'u1' }))
  const session = tx.draftSession.create.mock.calls[0][0].data as Obj
  const planWrite = tx.league.update.mock.calls.find(([a]: [Obj]) => a.data?.settings?.startupCollegeDraft)
  const c2cRow = tx.c2CLeagueConfig.upsert.mock.calls[0]?.[0]?.create as Obj | undefined
  const settings = tx.league.create.mock.calls[0]?.[0]?.data?.settings as Obj | undefined
  return { settings, session, plan: planWrite ? (planWrite[0].data.settings.startupCollegeDraft as Obj) : null, c2cRow }
}

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i)

/** Every Devy and C2C setup with a pro and a college side, and the seats of the roster it saves. */
const SETUPS = [
  { concept: 'devy', sport: 'NFL', pro: 22, college: 6 },
  { concept: 'devy', sport: 'NBA', pro: 17, college: 5 },
  { concept: 'c2c', sport: 'NFL', pro: 21, college: 19 },
  { concept: 'c2c', sport: 'NBA', pro: 15, college: 24 },
] as const

describe('the startup drafts have one round per saved roster seat', () => {
  it.each(SETUPS)('$sport $concept: these are the seats of the roster the league saves', ({ concept, sport, pro, college }) => {
    expect(startupDraftSeatsFromSlotMap(newLeagueRosterSlots(sport, concept)!)).toEqual({ pro, college })
  })

  it.each(SETUPS)('$sport $concept, two drafts', async ({ concept, sport, pro, college }) => {
    const { session, plan, settings, c2cRow } = await create(concept, sport)
    expect(session).toMatchObject({ rounds: pro, draftModeLabel: 'startup_pro' })
    expect(session.devyConfig?.devyRounds ?? session.c2cConfig?.collegeRounds).toEqual([])
    expect(plan).toEqual({ mode: 'separate', format: concept, status: 'pending', collegeRounds: college })
    expect(settings).toMatchObject({ draft_rounds: pro })
    if (c2cRow) expect(c2cRow).toMatchObject({ collegeRosterSize: college })
  })

  it.each(SETUPS)('$sport $concept, one merged draft: college rounds last', async ({ concept, sport, pro, college }) => {
    const { session, plan, settings } = await create(concept, sport, { mergedCollegeDraft: true })
    expect(session.draftModeLabel).toBeUndefined()
    expect(session.rounds).toBe(pro + college)
    expect(session.devyConfig?.devyRounds ?? session.c2cConfig?.collegeRounds).toEqual(range(pro + 1, pro + college))
    expect(plan).toMatchObject({ mode: 'merged', collegeRounds: college })
    expect(settings).toMatchObject({ draft_rounds: pro + college })
  })
})

describe('a new Devy / C2C league gets a pro draft, then a college draft (owner rule, 2026-11-22)', () => {
  it('NFL Devy: the first draft is pro-only and the college draft is queued', async () => {
    const { session, plan } = await create('devy', 'NFL')
    expect(session.draftModeLabel).toBe('startup_pro')
    expect(session.devyConfig).toMatchObject({ enabled: true, devyRounds: [] })
    expect(plan).toMatchObject({ mode: 'separate', format: 'devy', status: 'pending' })
    expect(plan!.collegeRounds).toBeGreaterThan(0)
  })

  it('NBA Devy: the pro draft has one round per active spot, the college draft one per devy seat', async () => {
    const { session, plan, settings } = await create('devy', 'NBA')
    expect(session).toMatchObject({ rounds: 17, draftModeLabel: 'startup_pro', devyConfig: { enabled: true, devyRounds: [] } })
    expect(plan).toMatchObject({ mode: 'separate', format: 'devy', status: 'pending', collegeRounds: 5 })
    // The settings hold the shape the league plays on (NbaRosterTemplates `devy`).
    expect(settings!.foundation_defaults.roster).toMatchObject({ devySlots: 5, rosterSize: 29, starterSlots: { PG: 1, SG: 1, G: 1, SF: 1, PF: 1, F: 1, C: 2, UTIL: 3 } })
  })

  it('NBA Devy, merged on: the same pro rounds, then one college-only round per devy seat, in one draft', async () => {
    const { session, plan, settings } = await create('devy', 'NBA', { mergedCollegeDraft: true })
    expect(session.draftModeLabel).toBeUndefined()
    expect(session).toMatchObject({ rounds: 22, devyConfig: { enabled: true, devyRounds: [18, 19, 20, 21, 22] } })
    expect(plan).toMatchObject({ mode: 'merged', collegeRounds: 5 })
    expect(settings).toMatchObject({ draft_rounds: 22 })
  })

  it('C2C: the settings row says which startup the league runs', async () => {
    const two = await create('c2c', 'NFL')
    expect(two.c2cRow).toMatchObject({ startupFormat: 'separate', mergedStartupDraft: false, separateStartupCollegeDraft: true })
    const one = await create('c2c', 'NFL', { mergedCollegeDraft: true })
    expect(one.c2cRow).toMatchObject({ startupFormat: 'merged', mergedStartupDraft: true })
  })

  it('a college-sport C2C league keeps its one draft: its pool does not separate the two', async () => {
    const { session, plan, c2cRow } = await create('c2c', 'NCAAF')
    expect(session.draftModeLabel).toBeUndefined()
    expect(plan).toBeNull()
    expect(c2cRow).toMatchObject({ startupFormat: 'merged', mergedStartupDraft: true })
  })

  it('persists the selected basketball College season through canonical creation', async () => {
    const { c2cRow, settings } = await create('c2c', 'NBA', { standingsModel: 'separate', collegeRegularSeasonWeeks: 16, collegePlayoffTeams: 4 })
    expect(c2cRow).toMatchObject({ standingsModel: 'separate' })
    expect(settings).toMatchObject({ c2c_college_regular_weeks: 16, c2c_college_playoff_teams: 4 })
  })

  it('keeps prospect rights without a scoring college lineup when Devy chooses it', async () => {
    const { plan, settings } = await create('devy', 'NFL', { devyCollegeScoring: false })
    expect(plan).toMatchObject({ format: 'devy' })
    expect(settings).toMatchObject({ devy_college_scoring: false })
  })

  it('a dynasty league is untouched', async () => {
    const { session, plan } = await create('dynasty', 'NFL')
    expect(session.draftModeLabel).toBeUndefined()
    expect(plan).toBeNull()
  })
})
