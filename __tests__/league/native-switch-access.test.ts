/**
 * Moving an imported league onto AllFantasy, and undoing that, is for the person who runs it on its own platform.
 * Importing it is not enough (lib/league/nativeSwitchAccess.ts).
 *
 * The shared commissioner rule (lib/league/commissionerAccess.ts) runs for real here, unmocked: it counts the importer
 * as head commissioner, so a refusal below can only come from the narrow check.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  viewer: 'importer',
  league: {} as Record<string, any>,
  conversion: null as Record<string, any> | null,
  audit: vi.fn(),
  convert: vi.fn(),
  undo: vi.fn(),
  preview: vi.fn(),
  readiness: vi.fn(),
  official: vi.fn(),
  end: vi.fn(),
  takeover: vi.fn(),
}))

vi.mock('server-only', () => ({}))
vi.mock('next-auth', () => ({ getServerSession: vi.fn(async () => ({ user: { id: h.viewer } })) }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    league: {
      findUnique: vi.fn(async () => h.league),
      // What readCommissionerStanding asks for: the viewer's own claimed teams.
      findFirst: vi.fn(async () => ({ ...h.league, teams: h.league.teams.filter((t: any) => t.claimedByUserId === h.viewer) })),
    },
    leagueTeam: { findMany: vi.fn(async () => []) },
    roster: { findMany: vi.fn(async () => []) },
    leagueInvite: { findFirst: vi.fn(async () => null) },
    leagueNativeConversion: { findUnique: vi.fn(async () => h.conversion) },
    auditFeedEntry: { create: h.audit },
  },
}))
vi.mock('@/lib/league/convertImportedLeagueInPlace', () => ({ convertImportedLeagueInPlace: h.convert, NativeConversionRefusal: class extends Error {} }))
vi.mock('@/lib/league/undoNativeConversion', () => ({ undoNativeConversion: h.undo, previewNativeUndo: h.preview, NativeUndoRefusal: class extends Error {} }))
vi.mock('@/lib/league/nativeReadiness', () => ({ checkNativeReadiness: h.readiness }))
vi.mock('@/lib/league/switching/makeLeagueOfficial', () => ({ makeLeagueOfficial: h.official, isSeasonInProgress: () => true }))
vi.mock('@/lib/league/switching/endSwitching', () => ({ endSwitchingPeriod: h.end }))
vi.mock('@/lib/zombie/importedTakeover', () => ({ takeOverImportedZombieLeague: h.takeover }))
vi.mock('@/lib/league/competitionTracker', () => ({ readCompetitionTracker: vi.fn() }))
vi.mock('@/lib/live-draft-engine/auth', () => ({ canAccessLeagueDraft: vi.fn(async () => true) }))
vi.mock('@/lib/league-access', () => ({ resolveLeagueAccess: vi.fn(async () => ({ isMember: true })) }))
vi.mock('@/lib/league/viewerTeams', () => ({ resolveViewingRoster: vi.fn(async () => null) }))

import { POST as convertPost } from '@/app/api/leagues/[leagueId]/convert-to-native/route'
import { GET as undoGet, POST as undoPost } from '@/app/api/leagues/[leagueId]/convert-to-native/undo/route'
import { GET as readinessGet } from '@/app/api/leagues/[leagueId]/native-readiness/route'
import { GET as switchingGet, POST as officialPost } from '@/app/api/leagues/[leagueId]/switching/route'
import { POST as endPost } from '@/app/api/leagues/[leagueId]/switching/end/route'
import { POST as trackerPost } from '@/app/api/leagues/[leagueId]/competition-tracker/route'
import { canCommissionerAct } from '@/lib/league/commissionerAccess'

const ctx = { params: Promise.resolve({ leagueId: 'L' }) }
const post = (body: unknown = {}) => new Request('http://localhost/api', { method: 'POST', body: JSON.stringify(body) })
const get = () => new Request('http://localhost/api')

/** A team as a sync writes it: the flag and the role come from the same field. */
const team = (ownerName: string, claimedByUserId: string | null, commissioner = false) => ({
  id: `t-${ownerName}`, ownerName, teamName: `${ownerName}'s team`, claimedByUserId, isCommissioner: commissioner, isCoCommissioner: false,
  role: commissioner ? 'commissioner' : 'member',
})
const MEMBER_IMPORT = [team('Sam', 'importer'), team('Marcus', null, true), team('Dana', 'dana', true)]
const COMMISSIONER_IMPORT = [team('Sam', 'importer', true), team('Marcus', null)]
const NONE_KNOWN = [team('Sam', 'importer'), team('Marcus', null)]

const items = { serum: 0, weapon_knife: 0, weapon_axe: 0, weapon_bow: 0, weapon_gun: 0, weapon_bomb: 0 }
const takeoverBody = {
  action: 'takeover', season: 2026, lastSettledWeek: 13, confirmed: true, confirmSchedule: true, reason: 'Checked against week 13.',
  teams: ['r1', 'r2'].map((rosterId) => ({ rosterId, role: 'Survivor', ambushes: 0, revealed: false, items })),
}

/** Every write that runs an imported league on AllFantasy, and the worker it must not reach when refused. */
const SWITCHES = [
  { name: 'the in-place switch', call: (extra = {}) => convertPost(post(extra), ctx), worker: h.convert },
  { name: '"Make it official"', call: (extra = {}) => officialPost(post(extra), ctx), worker: h.official },
  { name: 'the imported Zombie takeover', call: (extra = {}) => trackerPost(post({ ...takeoverBody, ...extra }), ctx), worker: h.takeover },
]

beforeEach(() => {
  vi.clearAllMocks()
  h.viewer = 'importer'
  h.league = { id: 'L', userId: 'importer', platform: 'sleeper', settings: {}, status: 'in_season', season: 2026, teams: MEMBER_IMPORT }
  h.conversion = null
  h.convert.mockResolvedValue({ kind: 'converted', conversionId: 'c' })
  h.official.mockResolvedValue({ ok: true, alreadyOfficial: false })
  h.end.mockResolvedValue({ ok: true })
  h.takeover.mockResolvedValue({ firstWeek: 14 })
  h.readiness.mockResolvedValue({ leagueId: 'L', status: 'ready', items: [] })
  h.preview.mockResolvedValue({ status: 'open', token: 'tok' })
  h.undo.mockResolvedValue({ kind: 'undone' })
})

const REFUSED = { code: 'not_host_commissioner', names: ['Marcus', 'Dana'], platformLabel: 'Sleeper' }

describe('someone who imported a league that other people run', () => {
  it('[control] still counts as head commissioner everywhere else', async () => {
    expect(await canCommissionerAct('L', 'importer', 'head')).toBe(true)
  })

  it.each(SWITCHES)('is refused $name, which names who can do it', async ({ call, worker }) => {
    const res = await call()
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ ...REFUSED, error: 'Only Marcus or Dana can switch this league to AllFantasy, because they run it on Sleeper.' })
    expect(worker).not.toHaveBeenCalled()
  })

  it.each(SWITCHES)('cannot get $name by saying they run it', async ({ call, worker }) => {
    expect((await call({ confirmCommissioner: true })).status).toBe(403)
    expect(worker).not.toHaveBeenCalled()
  })

  it('is refused the readiness check, before it reads the league', async () => {
    const res = await readinessGet(get(), ctx)
    expect(res.status).toBe(403)
    expect(await res.json()).toMatchObject(REFUSED)
    expect(h.readiness).not.toHaveBeenCalled()
  })

  it('is told who can switch by the in-season card, and is not asked to confirm', async () => {
    expect(await (await switchingGet(get(), ctx)).json()).toMatchObject({
      isHeadCommissioner: true, confirmCommissioner: false, onlyCommissioner: { names: ['Marcus', 'Dana'], platformLabel: 'Sleeper' },
    })
  })

  it("cannot end a move someone else made with \"Everyone's here\"", async () => {
    h.league.settings = { switching: { official: { at: 'x', byUserId: 'dana' }, teams: {} } }
    expect((await endPost(post(), ctx)).status).toBe(403)
    expect(h.end).not.toHaveBeenCalled()
  })

  it('is refused even after ticking "I am the commissioner" at import, when the platform says otherwise', async () => {
    // applyAttestedCommissioner sets the flag on their own team and leaves the role the platform gave it.
    h.league.teams = [{ ...team('Sam', 'importer'), isCommissioner: true }, team('Marcus', null, true)]
    h.league.settings = { commissionerAttestation: { accepted: true, appUserId: 'importer' } }
    for (const { call, worker } of SWITCHES) {
      expect((await call()).status).toBe(403)
      expect(worker).not.toHaveBeenCalled()
    }
  })
})

describe('the commissioner the platform names', () => {
  it.each(SWITCHES)('gets $name, with nothing extra to confirm or record', async ({ call, worker }) => {
    h.league.teams = COMMISSIONER_IMPORT
    expect((await call()).status).toBe(200)
    expect(worker).toHaveBeenCalledTimes(1)
    expect(h.audit).not.toHaveBeenCalled()
  })

  it.each(SWITCHES)('gets $name on a league somebody else imported', async ({ call, worker, name }) => {
    h.viewer = 'dana'
    const res = await call()
    expect(res.status).toBe(200)
    expect(worker, name).toHaveBeenCalledTimes(1)
  })

  it('gets a plain readiness report', async () => {
    h.league.teams = COMMISSIONER_IMPORT
    expect(await (await readinessGet(get(), ctx)).json()).toEqual({ leagueId: 'L', status: 'ready', items: [] })
  })
})

describe('a league whose import stored no commissioner', () => {
  beforeEach(() => { h.league = { ...h.league, platform: 'espn', teams: NONE_KNOWN } })

  it.each(SWITCHES)('asks before $name, and does nothing until they answer', async ({ call, worker }) => {
    const res = await call()
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({
      code: 'confirm_commissioner', platformLabel: 'ESPN', error: "Confirm that you're the commissioner of this league on ESPN first.",
    })
    expect(worker).not.toHaveBeenCalled()
  })

  it.each(SWITCHES)('goes ahead with $name once they say so, and records it', async ({ call, worker }) => {
    expect((await call({ confirmCommissioner: true })).status).toBe(200)
    expect(worker).toHaveBeenCalledTimes(1)
    expect(h.audit).toHaveBeenCalledWith({ data: expect.objectContaining({ leagueId: 'L', actorId: 'importer', type: 'league.switch_commissioner_confirmed' }) })
  })

  it('takes only a literal true as the answer', async () => {
    expect((await convertPost(post({ confirmCommissioner: 'yes' }), ctx)).status).toBe(409)
    expect(h.convert).not.toHaveBeenCalled()
  })

  it('tells both cards to ask', async () => {
    expect(await (await readinessGet(get(), ctx)).json()).toMatchObject({ status: 'ready', confirmCommissioner: true })
    expect(await (await switchingGet(get(), ctx)).json()).toMatchObject({ onlyCommissioner: null, confirmCommissioner: true })
  })

  it('does not ask again when they already said so at import', async () => {
    h.league.settings = { commissionerAttestation: { accepted: true, appUserId: 'importer' } }
    expect((await convertPost(post(), ctx)).status).toBe(200)
  })

  it('still refuses a plain member, who is not head commissioner here at all', async () => {
    h.viewer = 'stranger'
    for (const { call, worker } of SWITCHES) {
      expect((await call({ confirmCommissioner: true })).status).toBe(403)
      expect(worker).not.toHaveBeenCalled()
    }
  })

  it('a failed record does not turn a finished switch into an error', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    h.audit.mockRejectedValueOnce(new Error('db down'))
    expect((await convertPost(post({ confirmCommissioner: true }), ctx)).status).toBe(200)
  })
})

describe('a native league', () => {
  it('is unchanged: its owner is asked nothing new, whoever the team rows flag', async () => {
    h.league.platform = 'manual'
    for (const { call, worker } of SWITCHES) {
      expect((await call()).status).toBe(200)
      expect(worker).toHaveBeenCalledTimes(1)
    }
    expect(await (await readinessGet(get(), ctx)).json()).toEqual({ leagueId: 'L', status: 'ready', items: [] })
    expect((await undoGet(get(), ctx))!.status).toBe(200)
  })
})

describe('undo', () => {
  // The league is AllFantasy's by now, and its rows can have changed hands. Only the snapshot says who ran it before.
  const applied = (teams: unknown[], convertedByUserId = 'dana') => {
    h.league = { ...h.league, platform: 'manual', teams: [{ ...team('Sam', 'importer', true) }] }
    h.conversion = { status: 'applied', convertedByUserId, fromPlatform: 'sleeper', snapshot: { version: 1, league: { settings: {} }, teams } }
  }

  it('refuses the importer when someone else ran the league, for the list and for the undo itself', async () => {
    applied(MEMBER_IMPORT)
    expect((await undoGet(get(), ctx))!.status).toBe(403)
    const res = (await undoPost(post({ token: 'tok' }), ctx))!
    expect(res.status).toBe(403)
    expect(await res.json()).toMatchObject({ code: 'not_host_commissioner', error: expect.stringContaining('can undo the switch') })
    expect(h.preview).not.toHaveBeenCalled()
    expect(h.undo).not.toHaveBeenCalled()
  })

  it('lets the commissioner who ran it undo it', async () => {
    applied(COMMISSIONER_IMPORT, 'importer')
    expect((await undoGet(get(), ctx))!.status).toBe(200)
    expect((await undoPost(post({ token: 'tok' }), ctx))!.status).toBe(200)
    expect(h.undo).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['the snapshot names no commissioner', NONE_KNOWN],
    ['the snapshot is too old to say', [{ id: 't', externalId: '1', role: 'commissioner' }]],
  ])('when %s, only the person who switched the league may undo it', async (_why, teams) => {
    applied(teams, 'importer')
    expect((await undoPost(post({ token: 'tok' }), ctx))!.status).toBe(200)
    applied(teams, 'someone-else')
    expect((await undoPost(post({ token: 'tok' }), ctx))!.status).toBe(403)
    expect(h.undo).toHaveBeenCalledTimes(1)
  })

  it('leaves a switch that was already undone to the undo itself', async () => {
    applied(MEMBER_IMPORT)
    h.conversion!.status = 'undone'
    expect((await undoGet(get(), ctx))!.status).toBe(200)
  })
})

describe("\"Everyone's here\"", () => {
  it('is open to whoever made the league official, so a move already under way can finish', async () => {
    h.league.settings = { switching: { official: { at: 'x', byUserId: 'importer' }, teams: {} } }
    expect((await endPost(post(), ctx)).status).toBe(200)
    expect(h.end).toHaveBeenCalledTimes(1)
  })
})
