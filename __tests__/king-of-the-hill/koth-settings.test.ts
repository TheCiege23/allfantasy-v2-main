/**
 * The commissioner's King of the Hill settings: what may be changed, what is refused, and what is written.
 *
 *   - `planKothRulesPatch` checks a change before anything is saved. Nothing is clamped: a bonus of 80 is
 *     refused, not saved as 50.
 *   - `withKothRulesEdits` writes the change beside the league's other settings without touching them.
 *   - GET/PATCH /api/leagues/[leagueId]/king-of-the-hill: who may read, who may write, the season lock, the
 *     league log, and the exact settings written. (The same route against a real database, with the real
 *     permission rules: koth-settings-db.test.ts.)
 *   - A King of the Hill league cannot be switched to category or rotisserie scoring.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextResponse } from 'next/server'

const h = vi.hoisted(() => ({
  session: vi.fn(),
  membership: vi.fn(),
  commissioner: vi.fn(),
  locked: vi.fn(),
  status: vi.fn(),
  leagueUpdate: vi.fn(),
  leagueFindUnique: vi.fn(),
  auditCreate: vi.fn(),
}))

vi.mock('server-only', () => ({}))
vi.mock('next-auth', () => ({ getServerSession: h.session }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/league-access', () => ({ resolveLeagueMembership: h.membership }))
vi.mock('@/lib/league/league-access', () => ({ assertLeagueCommissioner: h.commissioner }))
vi.mock('@/lib/league/settingsLockGuard', () => ({ settingsLockedResponse: h.locked }))
vi.mock('@/lib/king-of-the-hill/service', () => ({ readKingOfTheHillHome: h.status }))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    league: { update: h.leagueUpdate, findUnique: h.leagueFindUnique },
    leagueAuditLog: { create: h.auditCreate },
  },
}))

import {
  KOTH_CROWN_BONUS_MAX,
  KOTH_DEFAULT_RULES,
  kingOfTheHillRuleLines,
  readKingOfTheHillRules,
  type KingOfTheHillRules,
} from '@/lib/king-of-the-hill/rules'
import { KOTH_EDITABLE_FIELDS, planKothRulesPatch, withKothRulesEdits } from '@/lib/king-of-the-hill/rulesPatch'
import { isBestBallKingOfTheHill } from '@/lib/king-of-the-hill/bestBall'
import { GET, PATCH } from '@/app/api/leagues/[leagueId]/king-of-the-hill/route'
import { switchLeagueScoringType } from '@/lib/league/scoringTypeSwitch'
import { KOTH_FAAB_ONLY_MESSAGE, kothRefusesWaiverType } from '@/lib/king-of-the-hill/waiverGuard'

const DEFAULTS: KingOfTheHillRules = { ...KOTH_DEFAULT_RULES }

describe('a commissioner’s change to the rules, checked before it is saved', () => {
  it('changes only what was sent and reports exactly what changed', () => {
    const plan = planKothRulesPatch(DEFAULTS, { crownBonus: 15, crownMode: 'top_score' })
    expect(plan).toMatchObject({ ok: true, changed: ['crownMode', 'crownBonus'] })
    if (!plan.ok) throw new Error('unreachable')
    expect(plan.rules).toEqual({ ...DEFAULTS, crownBonus: 15, crownMode: 'top_score' })
    // The edits carry every editable rule, so what is stored never depends on an older edit underneath it.
    expect(Object.keys(plan.edits).sort()).toEqual([...KOTH_EDITABLE_FIELDS].sort())
    expect(plan.edits).not.toHaveProperty('baseFormat')
  })

  it('accepts every value the create screen offers', () => {
    for (const crownBonus of [0, 0.5, 7.25, 10, 50]) expect(planKothRulesPatch(DEFAULTS, { crownBonus }).ok, String(crownBonus)).toBe(true)
    for (const dropCount of [0, 1, 2, 3]) expect(planKothRulesPatch(DEFAULTS, { dropCount }).ok, String(dropCount)).toBe(true)
    for (const crownMode of ['matchup', 'top_score']) expect(planKothRulesPatch(DEFAULTS, { crownMode }).ok, crownMode).toBe(true)
    for (const flag of [true, false]) expect(planKothRulesPatch(DEFAULTS, { playoffDrops: flag, playoffBonus: flag }).ok).toBe(true)
  })

  it('saving the rules as they are changes nothing', () => {
    expect(planKothRulesPatch(DEFAULTS, { ...DEFAULTS })).toMatchObject({ ok: true, changed: [] })
    expect(planKothRulesPatch(DEFAULTS, {})).toMatchObject({ ok: true, changed: [] })
    expect(planKothRulesPatch(DEFAULTS, null)).toMatchObject({ ok: true, changed: [] })
    // The base sent back unchanged (the editor shows it) is not a change either.
    expect(planKothRulesPatch(DEFAULTS, { baseFormat: 'redraft' })).toMatchObject({ ok: true, changed: [] })
  })

  it.each([
    ['crownBonus', KOTH_CROWN_BONUS_MAX + 30],
    ['crownBonus', -1],
    ['crownBonus', '15'],
    ['crownBonus', 10.123],
    ['crownBonus', Number.NaN],
    ['dropCount', 4],
    ['dropCount', -1],
    ['dropCount', 1.5],
    ['dropCount', '2'],
    ['crownMode', 'whoever'],
    ['crownMode', 3],
    ['playoffDrops', 'yes'],
    ['playoffBonus', 1],
    ['bestBall', 'yes'],
    ['baseFormat', 'keeper'],
    ['baseFormat', 'dynasty'],
  ] as const)('🛑 refuses %s = %j and names the field, saving nothing', (field, value) => {
    const plan = planKothRulesPatch(DEFAULTS, { crownBonus: 12, [field]: value })
    expect(plan).toMatchObject({ ok: false, field })
    if (plan.ok) throw new Error('unreachable')
    expect(plan.error.length).toBeGreaterThan(10)
  })

  it('the base cannot be moved even alongside valid changes', () => {
    const keeper: KingOfTheHillRules = { ...DEFAULTS, baseFormat: 'keeper' }
    expect(planKothRulesPatch(keeper, { baseFormat: 'redraft', crownBonus: 5 })).toMatchObject({ ok: false, field: 'baseFormat' })
    expect(planKothRulesPatch(keeper, { baseFormat: 'keeper', crownBonus: 5 })).toMatchObject({ ok: true, changed: ['crownBonus'] })
  })
})

describe('writing the change into the league’s settings', () => {
  const created = {
    inviteCode: 'KEEP',
    scoring_mode: 'points',
    conceptSetup: { visibility: 'private', kingOfTheHill: { ...DEFAULTS, baseFormat: 'keeper' } },
    conceptRules: { concept: 'keeper', aliasTags: ['king_of_the_hill'], extensions: { pirate: { limit: 3 } } },
  }

  it('keeps every other setting, the creation record, and other formats’ rules exactly as they were', () => {
    const plan = planKothRulesPatch(readKingOfTheHillRules(created), { crownBonus: 20, dropCount: 1 })
    if (!plan.ok) throw new Error(plan.error)
    const revised = withKothRulesEdits(created, plan.edits)
    expect(revised.inviteCode).toBe('KEEP')
    expect(revised.scoring_mode).toBe('points')
    expect(revised.conceptSetup).toEqual(created.conceptSetup)
    expect(revised.conceptRules).toMatchObject({ concept: 'keeper', aliasTags: ['king_of_the_hill'], extensions: { pirate: { limit: 3 } } })
    // The league now plays the new rules, on the base it was created on.
    expect(readKingOfTheHillRules(revised)).toEqual({ ...DEFAULTS, baseFormat: 'keeper', crownBonus: 20, dropCount: 1 })
    // The input was not modified in place.
    expect(created.conceptRules.extensions).toEqual({ pirate: { limit: 3 } })
  })

  it('a second change lands on top of the first', () => {
    const first = planKothRulesPatch(readKingOfTheHillRules(created), { crownBonus: 20 })
    if (!first.ok) throw new Error(first.error)
    const afterFirst = withKothRulesEdits(created, first.edits)
    const second = planKothRulesPatch(readKingOfTheHillRules(afterFirst), { crownMode: 'top_score' })
    if (!second.ok) throw new Error(second.error)
    expect(second.changed).toEqual(['crownMode'])
    expect(readKingOfTheHillRules(withKothRulesEdits(afterFirst, second.edits)))
      .toEqual({ ...DEFAULTS, baseFormat: 'keeper', crownBonus: 20, crownMode: 'top_score' })
  })

  it('works on a league with no settings at all', () => {
    const plan = planKothRulesPatch(readKingOfTheHillRules(null), { crownBonus: 5 })
    if (!plan.ok) throw new Error(plan.error)
    expect(readKingOfTheHillRules(withKothRulesEdits(null, plan.edits)).crownBonus).toBe(5)
  })
})

describe('the King of the Hill settings route', () => {
  const settings = () => ({
    inviteCode: 'KEEP',
    conceptSetup: { kingOfTheHill: { ...DEFAULTS } },
    conceptRules: { concept: 'redraft', aliasTags: ['king_of_the_hill'] },
  })
  const league = (over: Record<string, unknown> = {}) => ({ id: 'L1', leagueType: 'redraft', leagueVariant: 'king_of_the_hill', settings: settings(), teams: [], ...over })
  const ctx = { params: Promise.resolve({ leagueId: 'L1' }) }
  const patch = (body: unknown) => PATCH(new Request('http://x/api/leagues/L1/king-of-the-hill', { method: 'PATCH', body: JSON.stringify(body) }) as never, ctx)
  const get = () => GET(new Request('http://x/api/leagues/L1/king-of-the-hill') as never, ctx)
  const status = () => ({
    rules: { ...DEFAULTS }, season: 2026, king: { rosterId: 'r1', teamName: 'Kings', sinceWeek: 3 }, champion: null, pastKings: [], history: [],
  })

  beforeEach(() => {
    vi.clearAllMocks()
    h.session.mockResolvedValue({ user: { id: 'commish' } })
    h.membership.mockResolvedValue({ ok: true, access: { isMember: true } })
    h.commissioner.mockResolvedValue({ ok: true, league: league() })
    h.locked.mockResolvedValue(null)
    h.status.mockResolvedValue(status())
    h.leagueUpdate.mockResolvedValue({})
    h.auditCreate.mockResolvedValue({})
  })

  describe('reading', () => {
    it('signed out: refused', async () => {
      h.session.mockResolvedValue(null)
      expect((await get()).status).toBe(401)
      expect(h.status).not.toHaveBeenCalled()
    })

    it('not in the league: refused, and the crown is never read', async () => {
      h.membership.mockResolvedValue({ ok: false, status: 403, reason: 'not_member' })
      expect((await get()).status).toBe(403)
      expect(h.status).not.toHaveBeenCalled()
    })

    it('a member sees the King, the rules and the season in words, and cannot edit', async () => {
      h.session.mockResolvedValue({ user: { id: 'member' } })
      h.commissioner.mockResolvedValue({ ok: false, status: 403, error: 'Forbidden' })
      const res = await get()
      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body).toMatchObject({ king: { teamName: 'Kings', sinceWeek: 3 }, rules: DEFAULTS, canEdit: false })
      expect(body.lines).toEqual(kingOfTheHillRuleLines(DEFAULTS))
      // The crown is read for the person asking, so "you wear the crown" is only ever told to the King.
      expect(h.status).toHaveBeenCalledWith('L1', 'member')
    })

    it('the commissioner sees the same and may edit', async () => {
      expect(await (await get()).json()).toMatchObject({ canEdit: true, rules: DEFAULTS })
    })

    it('a league that is not King of the Hill says so', async () => {
      h.status.mockResolvedValue(null)
      const res = await get()
      expect(res.status).toBe(404)
      expect((await res.json()).error).toBe('This is not a King of the Hill league.')
    })

    it('a failure reading the crown is a plain message, never a stack trace', async () => {
      const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
      h.status.mockRejectedValue(new Error('connection reset at 10.0.0.5:5432'))
      const res = await get()
      expect(res.status).toBe(500)
      expect(JSON.stringify(await res.json())).not.toContain('10.0.0.5')
      spy.mockRestore()
    })
  })

  describe('changing the rules', () => {
    it('signed out: refused', async () => {
      h.session.mockResolvedValue(null)
      expect((await patch({ crownBonus: 15 })).status).toBe(401)
      expect(h.leagueUpdate).not.toHaveBeenCalled()
    })

    it('🛑 a member who is not the commissioner cannot change them', async () => {
      h.commissioner.mockResolvedValue({ ok: false, status: 403, error: 'Forbidden' })
      const res = await patch({ crownBonus: 50 })
      expect(res.status).toBe(403)
      expect((await res.json()).error).toMatch(/Only the commissioner/)
      expect(h.leagueUpdate).not.toHaveBeenCalled()
      expect(h.auditCreate).not.toHaveBeenCalled()
      // It was asked as a league-level commissioner power, not a lesser scope.
      expect(h.commissioner).toHaveBeenCalledWith('L1', 'commish', 'league')
    })

    it('a league that is not King of the Hill has no such rules to change', async () => {
      h.commissioner.mockResolvedValue({ ok: true, league: league({ leagueVariant: null, settings: {} }) })
      const res = await patch({ crownBonus: 15 })
      expect(res.status).toBe(400)
      expect(h.leagueUpdate).not.toHaveBeenCalled()
    })

    it('🛑 format rules locked for the season: refused with the lock’s own answer', async () => {
      h.locked.mockResolvedValue(NextResponse.json({ error: 'Format rules are locked', code: 'settings_locked' }, { status: 423 }))
      const res = await patch({ crownBonus: 15 })
      expect(res.status).toBe(423)
      expect(h.locked).toHaveBeenCalledWith('L1', 'format')
      expect(h.leagueUpdate).not.toHaveBeenCalled()
    })

    it.each([
      [{ crownBonus: 180 }, 'crownBonus'],
      [{ dropCount: 7 }, 'dropCount'],
      [{ crownMode: 'coin_flip' }, 'crownMode'],
      [{ playoffDrops: 'on' }, 'playoffDrops'],
      [{ baseFormat: 'keeper' }, 'baseFormat'],
    ])('🛑 %j is refused, names the field, and writes nothing', async (body, field) => {
      const res = await patch(body)
      expect(res.status).toBe(400)
      expect((await res.json()).field).toBe(field)
      expect(h.leagueUpdate).not.toHaveBeenCalled()
      expect(h.auditCreate).not.toHaveBeenCalled()
    })

    it('a body that is not JSON changes nothing and is not an error', async () => {
      const res = await PATCH(new Request('http://x', { method: 'PATCH', body: 'not json' }) as never, ctx)
      expect(res.status).toBe(200)
      expect((await res.json()).changed).toEqual([])
      expect(h.leagueUpdate).not.toHaveBeenCalled()
    })

    it('🛑 best ball lineups: switched before the draft, with the lineup flag beside the rule', async () => {
      h.commissioner.mockResolvedValue({ ok: true, league: league({ platform: 'allfantasy', status: 'pre_draft' }) })
      expect((await (await get()).json()).bestBallSwitch).toBe('open')
      const res = await patch({ bestBall: true })
      expect(res.status).toBe(200)
      expect(await res.json()).toMatchObject({ changed: ['bestBall'], rules: { ...DEFAULTS, bestBall: true } })
      const written = h.leagueUpdate.mock.calls[0]![0].data.settings
      expect(written).toMatchObject({ inviteCode: 'KEEP', best_ball: true })
      expect(isBestBallKingOfTheHill(league({ settings: written }))).toBe(true)

      // And off again: both halves go together, so no screen says lineups set themselves while scoring reads a saved one.
      h.commissioner.mockResolvedValue({ ok: true, league: league({ platform: 'allfantasy', status: 'pre_draft', settings: written }) })
      expect((await patch({ bestBall: false })).status).toBe(200)
      const off = h.leagueUpdate.mock.calls[1]![0].data.settings
      expect(off.best_ball).toBe(false)
      expect(isBestBallKingOfTheHill(league({ settings: off }))).toBe(false)
    })

    it.each(['drafting', 'in_season', 'complete'])('🛑 best ball lineups are locked once the league is %s, and the other rules still save', async (stage) => {
      h.commissioner.mockResolvedValue({ ok: true, league: league({ platform: 'allfantasy', status: stage }) })
      expect((await (await get()).json()).bestBallSwitch).toBe('locked')
      const res = await patch({ bestBall: true, crownBonus: 15 })
      expect(res.status).toBe(400)
      expect(await res.json()).toMatchObject({ field: 'bestBall', error: 'Best ball lineups can be changed only before the draft starts.' })
      expect(h.leagueUpdate).not.toHaveBeenCalled()
      // Sent back as it already is, it is not a change.
      expect((await patch({ bestBall: false, crownBonus: 15 })).status).toBe(200)
      expect(h.leagueUpdate.mock.calls[0]![0].data.settings).not.toHaveProperty('best_ball')
    })

    it('an imported league’s lineups are its own platform’s, so the switch is not offered', async () => {
      const imported = league({ platform: 'sleeper', status: 'pre_draft', settings: { ...settings(), best_ball: 1 } })
      h.commissioner.mockResolvedValue({ ok: true, league: imported })
      expect((await (await get()).json()).bestBallSwitch).toBe('not_offered')
      expect((await patch({ bestBall: true })).status).toBe(400)
      // Another rule saves, and the platform's own flag is left alone. It does not make AllFantasy score best ball.
      expect((await patch({ crownBonus: 15 })).status).toBe(200)
      expect(h.leagueUpdate.mock.calls[0]![0].data.settings.best_ball).toBe(1)
      expect(isBestBallKingOfTheHill(imported)).toBe(false)
    })

    it('saves the change, keeps everything else, logs it, and answers with the rules now in force', async () => {
      const res = await patch({ crownMode: 'top_score', crownBonus: 12.5, dropCount: 2, playoffDrops: true, playoffBonus: false })
      expect(res.status).toBe(200)
      const expected: KingOfTheHillRules = { baseFormat: 'redraft', crownMode: 'top_score', crownBonus: 12.5, dropCount: 2, playoffDrops: true, playoffBonus: false, bestBall: false }
      const body = await res.json()
      expect(body.rules).toEqual(expected)
      expect(body.lines).toEqual(kingOfTheHillRuleLines(expected))
      const moved = KOTH_EDITABLE_FIELDS.filter((field) => field !== 'bestBall').sort()
      expect(body.changed.sort()).toEqual(moved)

      expect(h.leagueUpdate).toHaveBeenCalledTimes(1)
      const call = h.leagueUpdate.mock.calls[0]![0]
      expect(call.where).toEqual({ id: 'L1' })
      // Only `settings` is written: never the league's type, variant, scoring or waivers.
      expect(Object.keys(call.data)).toEqual(['settings'])
      expect(call.data.settings).toMatchObject({ inviteCode: 'KEEP', conceptSetup: settings().conceptSetup, conceptRules: { concept: 'redraft', aliasTags: ['king_of_the_hill'] } })
      // What was written is what the weekly crown run will read.
      expect(readKingOfTheHillRules(call.data.settings)).toEqual(expected)

      expect(h.auditCreate).toHaveBeenCalledTimes(1)
      expect(h.auditCreate.mock.calls[0]![0].data).toMatchObject({
        leagueId: 'L1', userId: 'commish', actionType: 'settings_patch',
        metadata: { section: 'conceptRules', format: 'king_of_the_hill' },
      })
      expect(h.auditCreate.mock.calls[0]![0].data.metadata.fields.sort()).toEqual(moved)
    })

    it('saving the rules unchanged writes nothing and logs nothing', async () => {
      const res = await patch({ ...DEFAULTS })
      expect(res.status).toBe(200)
      expect(await res.json()).toMatchObject({ changed: [], rules: DEFAULTS })
      expect(h.leagueUpdate).not.toHaveBeenCalled()
      expect(h.auditCreate).not.toHaveBeenCalled()
    })

    it('a failed log line does not fail a save that already landed', async () => {
      const spy = vi.spyOn(console, 'warn').mockImplementation(() => {})
      h.auditCreate.mockRejectedValue(new Error('log table unavailable'))
      const res = await patch({ crownBonus: 15 })
      expect(res.status).toBe(200)
      expect(h.leagueUpdate).toHaveBeenCalledTimes(1)
      spy.mockRestore()
    })
  })
})

describe('a King of the Hill league stays on points scoring', () => {
  const nba = (over: Record<string, unknown> = {}) => ({
    sport: 'NBA', season: 2026, leagueType: 'redraft', leagueVariant: 'king_of_the_hill',
    settings: { scoring_mode: 'points', conceptSetup: { kingOfTheHill: { ...DEFAULTS } }, conceptRules: { aliasTags: ['king_of_the_hill'] } },
    ...over,
  })

  beforeEach(() => vi.clearAllMocks())

  it.each(['h2h_category', 'roto'])('🛑 a switch to %s is refused in words and nothing is saved', async (mode) => {
    h.leagueFindUnique.mockResolvedValue(nba())
    const result = await switchLeagueScoringType({ leagueId: 'L1', userId: 'commish', input: { mode }, midSeason: false })
    expect(result).toMatchObject({ ok: false, status: 409, code: 'king_of_the_hill_points_only' })
    if (result.ok) throw new Error('unreachable')
    expect(result.error).toMatch(/stays on points scoring/)
    expect(h.leagueUpdate).not.toHaveBeenCalled()
  })

  it('re-saving points is not a change and is not refused', async () => {
    h.leagueFindUnique.mockResolvedValue(nba())
    expect(await switchLeagueScoringType({ leagueId: 'L1', userId: 'commish', input: { mode: 'points' }, midSeason: false }))
      .toMatchObject({ ok: true, changed: false })
  })

  it('a plain NBA Redraft league is not refused by this rule', async () => {
    h.leagueFindUnique.mockResolvedValue(nba({ leagueVariant: null, settings: { scoring_mode: 'points' } }))
    const result = await switchLeagueScoringType({ leagueId: 'L1', userId: 'commish', input: { mode: 'h2h_category' }, midSeason: false }).catch((error: unknown) => error)
    // It goes on to the save (which this file does not stage): whatever happens next, it is not this refusal.
    expect(JSON.stringify(result)).not.toContain('king_of_the_hill_points_only')
  })
})

describe('a King of the Hill league stays on FAAB waivers', () => {
  const koth = { leagueType: 'redraft', leagueVariant: 'king_of_the_hill', settings: {} }

  it.each(['rolling', 'rolling_priority', 'reverse_standings', 'reverse_order', 'fcfs', 'continual', 'standard', 'none'])('🛑 a switch to "%s" is refused', (type) => {
    expect(kothRefusesWaiverType(koth, type)).toBe(true)
    expect(kothRefusesWaiverType({ ...koth, leagueType: 'keeper' }, type)).toBe(true)
  })

  it('FAAB in any spelling, or no type sent at all, is never refused', () => {
    for (const type of ['faab', 'FAAB', ' Faab ', undefined, null, '', 5]) expect(kothRefusesWaiverType(koth, type), String(type)).toBe(false)
  })

  it('every other league changes its waiver type as before', () => {
    for (const type of ['rolling', 'fcfs', 'reverse_standings', 'faab']) {
      expect(kothRefusesWaiverType({ leagueType: 'redraft', leagueVariant: null, settings: {} }, type)).toBe(false)
      expect(kothRefusesWaiverType({ leagueType: 'dynasty', leagueVariant: 'pirate', settings: {} }, type)).toBe(false)
      expect(kothRefusesWaiverType(null, type)).toBe(false)
    }
  })

  it('the refusal says what the commissioner can still change', () => {
    expect(KOTH_FAAB_ONLY_MESSAGE).toMatch(/FAAB budget/)
    expect(KOTH_FAAB_ONLY_MESSAGE).toMatch(/when waivers run/)
  })
})
