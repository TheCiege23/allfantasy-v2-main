/**
 * Dynasty best ball (2026-12-03, lib/dynasty/dynastyBestBall.ts): a dynasty league whose lineups set themselves.
 * Saved as a dynasty league plus `settings.best_ball` and `settings.dynasty_best_ball` — never `bestBallMode`,
 * which would make it a Best Ball league everywhere (draft-only rosters, no trades).
 */
import { afterEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ prisma: { league: { findUnique: vi.fn(), create: vi.fn() } } }))
vi.mock('@/lib/prisma', () => ({ prisma: m.prisma }))

import { canChangeDynastyBestBall, isBestBallDynasty, isProDynastyRow, readDynastyBestBall } from '@/lib/dynasty/dynastyBestBall'
import { lineupSetsItself } from '@/lib/guillotine/guillotineBestBall'
import { resolveBestBallLeagueState } from '@/lib/bestball/bestBallLeagueState'
import { validateCreatePayload } from '@/lib/league-creation/canonical/validateCreateLeague'
import { createCanonicalLeagueInTransaction } from '@/lib/league-creation/canonical/createCanonicalLeagueInTransaction'
import { runPresetEngine } from '@/lib/league-creation/preset-engine/runPresetEngine'
import { submitCreateLeagueV2 } from '@/lib/create-league-v2/submit'
import { DEFAULT_V2_STATE, getDefaultDynastySetup, type CreateLeagueV2State } from '@/lib/create-league-v2/state'

type Obj = Record<string, any>

const ON = { best_ball: true, dynasty_best_ball: true }
const dynastyRow = (settings: unknown, over: Obj = {}) => ({ leagueType: 'dynasty', isDynasty: true, platform: 'allfantasy', sport: 'NFL', settings, ...over })

describe('the dynasty best ball rule', () => {
  it('needs both keys: the AllFantasy marker and the lineup flag', () => {
    expect(readDynastyBestBall(ON)).toBe(true)
    expect(readDynastyBestBall({ dynasty_best_ball: true })).toBe(false)
    expect(readDynastyBestBall({ best_ball: true })).toBe(false)
    expect(readDynastyBestBall(null)).toBe(false)
  })

  it('sets the lineup itself, which is the test scoring and the lineup saves use', () => {
    expect(isBestBallDynasty(dynastyRow(ON))).toBe(true)
    expect(lineupSetsItself(dynastyRow(ON))).toBe(true)
  })

  it('[control] an imported Sleeper dynasty best ball league is unchanged: its provider sets the lineup', () => {
    const imported = dynastyRow({ best_ball: 1 }, { platform: 'sleeper' })
    expect(isBestBallDynasty(imported)).toBe(false)
    expect(lineupSetsItself(imported)).toBe(false)
    expect(lineupSetsItself(dynastyRow({}))).toBe(false)
  })

  it('a guillotine row is a Guilly league whatever its settings say', () => {
    expect(isBestBallDynasty(dynastyRow(ON, { leagueType: 'guillotine', guillotineMode: true }))).toBe(false)
  })

  it('reads as its own shape: weekly, head-to-head, and no best ball limit on trades or waivers', () => {
    const state = resolveBestBallLeagueState(dynastyRow(ON))
    expect(state).toEqual({
      shape: 'dynasty',
      lineupSetsItself: true,
      scoringPeriod: 'weekly',
      transactions: { waivers: null, freeAgency: null, trades: null },
      competition: 'head_to_head',
    })
  })

  it('[control] Classic Best Ball still refuses trades', () => {
    const classic = resolveBestBallLeagueState({ leagueType: 'best_ball', bestBallMode: true, platform: 'allfantasy', settings: {}, bbTradesEnabled: true })
    expect(classic.shape).toBe('classic')
    expect(classic.transactions.trades).toBe(false)
  })

  it('only a pro dynasty league can switch it on', () => {
    expect(isProDynastyRow({ leagueType: 'dynasty' })).toBe(true)
    expect(isProDynastyRow({ leagueType: 'redraft', leagueVariant: 'dynasty' })).toBe(true)
    for (const no of [{ leagueType: 'devy' }, { leagueType: 'c2c' }, { leagueType: 'redraft' }, { leagueType: 'best_ball', bestBallMode: true }, { leagueType: 'dynasty', guillotineMode: true }, { leagueType: 'dynasty', leagueVariant: 'devy' }]) {
      expect(isProDynastyRow(no), JSON.stringify(no)).toBe(false)
    }
  })

  it('can change only before the draft', () => {
    expect(canChangeDynastyBestBall({ status: 'pre_draft' })).toBe(true)
    expect(canChangeDynastyBestBall({ status: 'setup' })).toBe(true)
    expect(canChangeDynastyBestBall({ status: 'drafting' })).toBe(false)
    expect(canChangeDynastyBestBall({ status: 'in_season' })).toBe(false)
  })
})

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

/** Validate and create a canonical body exactly as POST /api/leagues does; returns League.create data. */
async function createFromCanonicalBody(raw: unknown): Promise<Obj> {
  const validated = validateCreatePayload(raw)
  if (!validated.ok) throw new Error(`refused: ${validated.error}`)
  const tx = buildTx()
  await createCanonicalLeagueInTransaction(tx as any, 'u1', validated.data as any, runPresetEngine({ ...(validated.data as any), commissionerId: 'u1' }))
  return tx.league.create.mock.calls[0][0].data as Obj
}

/** What the wizard posts to POST /api/leagues for this state. */
async function wizardBody(state: CreateLeagueV2State): Promise<Obj> {
  let body: Obj | null = null
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: { body: string }) => {
    body = JSON.parse(init.body)
    return new Response(JSON.stringify({ ok: true, league: { id: 'x' } }), { status: 200 })
  }))
  await submitCreateLeagueV2(state)
  if (!body) throw new Error('wizard posted nothing')
  return body
}

const dynastyState = (over: Partial<CreateLeagueV2State> = {}): CreateLeagueV2State => ({
  ...DEFAULT_V2_STATE,
  sport: 'NFL',
  leagueType: 'dynasty',
  leagueTypeTouched: true,
  teamCount: 12,
  draftType: 'snake',
  scoringPresetId: 'ppr',
  name: 'Forever Best Ball',
  dynasty: getDefaultDynastySetup('NFL', 'snake'),
  ...over,
})

describe('creating a dynasty best ball league', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('the wizard switch saves a dynasty league with both keys, never bestBallMode, trades of picks on', async () => {
    const body = await wizardBody(dynastyState({ dynastyBestBall: true }))
    expect(body.conceptSetup.dynastyBestBall).toBe(true)
    const data = await createFromCanonicalBody(body)
    expect(data.leagueType).toBe('dynasty')
    expect(data.isDynasty).toBe(true)
    expect(data.bestBallMode).not.toBe(true)
    expect(data.draftPickTrading).toBe(true)
    expect(data.settings.best_ball).toBe(true)
    expect(data.settings.dynasty_best_ball).toBe(true)
    expect(lineupSetsItself(data)).toBe(true)
  })

  it('[control] a dynasty league without the switch is unchanged', async () => {
    const body = await wizardBody(dynastyState())
    expect(body.conceptSetup.dynastyBestBall).toBeUndefined()
    const data = await createFromCanonicalBody(body)
    expect(data.settings.best_ball).toBeUndefined()
    expect(data.settings.dynasty_best_ball).toBeUndefined()
    expect(lineupSetsItself(data)).toBe(false)
  })

  it('a switch left on after changing to another league type is not sent', async () => {
    const body = await wizardBody(dynastyState({ leagueType: 'redraft', dynastyBestBall: true }))
    expect(body.conceptSetup.dynastyBestBall).toBeUndefined()
  })

  it('the server ignores the switch on anything but a pro dynasty league', async () => {
    const body = await wizardBody(dynastyState({ leagueType: 'redraft' }))
    const data = await createFromCanonicalBody({ ...body, conceptSetup: { ...body.conceptSetup, dynastyBestBall: true } })
    expect(data.settings.dynasty_best_ball).toBeUndefined()
    expect(data.settings.best_ball).toBeUndefined()
  })
})
