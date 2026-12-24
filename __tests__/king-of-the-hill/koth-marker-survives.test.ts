/**
 * A King of the Hill league is a Redraft or Keeper league with `leagueVariant: 'king_of_the_hill'`. That one column
 * is what says the league plays for a crown, and two ordinary commissioner actions used to write over it:
 *
 *   1. RENEWING for next season with a different format picked wrote the new format into `leagueVariant`
 *      (step 5 of POST /api/commissioner/leagues/[leagueId]/renew). The league came back as a plain league.
 *   2. CONFIRMING THE LEAGUE'S TYPE as its own base ("Redraft" on a King of the Hill Redraft league) wrote the
 *      format name over the variant (lib/league/nativeFormatPatch.ts), the same way an IDP league once lost `idp`.
 *
 * Here: both keep the crown; a real change to another format takes King of the Hill off the league cleanly; and
 * every other league is written exactly as before.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  session: vi.fn(),
  leagueFindUnique: vi.fn(),
  leagueUpdate: vi.fn(),
  leagueSeasonFindUnique: vi.fn(),
  leagueSeasonUpsert: vi.fn(),
  redraftSeasonFindFirst: vi.fn(),
  teamUpdateMany: vi.fn(),
  teamCount: vi.fn(),
  lock: vi.fn(),
  renewRedraft: vi.fn(),
}))

vi.mock('server-only', () => ({}))
vi.mock('next-auth', () => ({ getServerSession: h.session }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/commissioner/CommissionerChangeNotifier', () => ({ notifyCommissionerChange: vi.fn().mockResolvedValue(undefined) }))
vi.mock('@/lib/commissioner/CommissionerRatingTrigger', () => ({ checkAndTriggerRatingIfOffseason: vi.fn().mockResolvedValue(undefined) }))
vi.mock('@/lib/league/structuralSettingsLock', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  structuralSettingsLockReason: h.lock,
}))
vi.mock('@/lib/salary-cap/SalaryCapLeagueConfig', () => ({ upsertSalaryCapConfig: vi.fn(async () => ({})) }))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    zombieLeague: { findUnique: vi.fn().mockResolvedValue(null) },
    league: { findUnique: h.leagueFindUnique, update: h.leagueUpdate },
    leagueSeason: { findUnique: h.leagueSeasonFindUnique, upsert: h.leagueSeasonUpsert },
    redraftSeason: { findFirst: h.redraftSeasonFindFirst },
    leagueTeam: { updateMany: h.teamUpdateMany, count: h.teamCount },
    roster: { updateMany: vi.fn().mockResolvedValue({ count: 0 }), findMany: vi.fn().mockResolvedValue([]) },
    leagueSettings: { findUnique: vi.fn().mockResolvedValue(null) },
    findLeagueListing: { upsert: vi.fn(), findFirst: vi.fn().mockResolvedValue(null) },
    legacyTournamentLeague: { findFirst: vi.fn().mockResolvedValue(null) },
    redraftLeagueMember: { findUnique: vi.fn().mockResolvedValue(null) },
  },
}))
// The season engine's own renewal is __tests__/king-of-the-hill/koth-full-season.test.ts (it plays the renewal for
// real). Here it reports "no season engine", so the route's own writes are what is checked.
vi.mock('@/lib/redraft/offseason/renewRedraftLeague', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/redraft/offseason/renewRedraftLeague')>()),
  renewRedraftLeague: h.renewRedraft,
}))
vi.mock('@/lib/league/commissionerAccess', async () => (await import('../helpers/commissionerAccessMock')).accessFromOwner(() => 'commish'))

import { lineupSetsItself } from '@/lib/guillotine/guillotineBestBall'
import { nativeFormatPatch } from '@/lib/league/nativeFormatPatch'
import { confirmLeagueType } from '@/lib/career/leagueTypeConfirmation'
import { KOTH_DEFAULT_RULES, isKingOfTheHillLeague, readKingOfTheHillRules } from '@/lib/king-of-the-hill/rules'
import { kingOfTheHillRenewalBase, renewalKindFromSelection, resolveCurrentRenewalFormat } from '@/lib/leagues/renewalPolicy'

type Base = 'redraft' | 'keeper'

/** The settings a King of the Hill league is created with, plus a commissioner's later edit (+15). */
const kothSettings = (base: Base) => ({
  inviteCode: 'KEEP',
  league_type: base,
  conceptSetup: { kingOfTheHill: { ...KOTH_DEFAULT_RULES, baseFormat: base } },
  conceptRules: { concept: base, aliasTags: ['king_of_the_hill'], extensions: { kingOfTheHill: { crownBonus: 15 } } },
})
const stored = (base: Base) => ({ leagueType: base, leagueVariant: 'king_of_the_hill' })

describe('the format patch on a King of the Hill league', () => {
  it.each(['redraft', 'keeper'] as const)('🛑 re-confirming the %s base keeps the crown', (base) => {
    const patch = nativeFormatPatch(base, kothSettings(base), stored(base))
    expect(patch.leagueVariant).toBe('king_of_the_hill')
    const after = { leagueType: base, leagueVariant: patch.leagueVariant, settings: patch.settings }
    expect(isKingOfTheHillLeague(after)).toBe(true)
    // The rules, the commissioner's edit and everything else in settings are untouched.
    expect(readKingOfTheHillRules(patch.settings)).toEqual({ ...KOTH_DEFAULT_RULES, baseFormat: base, crownBonus: 15 })
    expect(patch.settings).toMatchObject({ inviteCode: 'KEEP', league_type: base, conceptRules: { concept: base, aliasTags: ['king_of_the_hill'] } })
    expect(patch).toMatchObject({ isDynasty: false, guillotineMode: false, survivorMode: false, bestBallMode: false })
  })

  it('asked to be "King of the Hill" while it already is, it stays on the base it sits on', () => {
    // The format behind the name defaults to Redraft; a Keeper-based league must not be moved to it.
    const patch = nativeFormatPatch('king_of_the_hill', kothSettings('keeper'), stored('keeper'))
    expect(patch.leagueVariant).toBe('king_of_the_hill')
    expect(patch.settings).toMatchObject({ league_type: 'keeper', leagueType: 'keeper', conceptRules: { concept: 'keeper' } })
  })

  it.each(['dynasty', 'guillotine', 'best_ball'])('a real change to %s takes King of the Hill off the league', (next) => {
    const patch = nativeFormatPatch(next, kothSettings('redraft'), stored('redraft'))
    expect(patch.leagueVariant).toBe(next)
    expect((patch.settings.conceptRules as { aliasTags: string[] }).aliasTags).toEqual([])
    // No variant, no type and no alias left that would keep the crown running where nobody can see it.
    expect(isKingOfTheHillLeague({ leagueType: next, leagueVariant: patch.leagueVariant, settings: patch.settings })).toBe(false)
  })

  it('🛑 best ball lineups stay with the crown, and leave with it', () => {
    const settings = { ...kothSettings('redraft'), best_ball: true, conceptSetup: { kingOfTheHill: { ...KOTH_DEFAULT_RULES, bestBall: true } } }
    const league = { ...stored('redraft'), settings }
    expect(lineupSetsItself(league)).toBe(true)
    const kept = nativeFormatPatch('redraft', settings, stored('redraft'))
    expect(lineupSetsItself({ leagueType: 'redraft', leagueVariant: kept.leagueVariant, settings: kept.settings })).toBe(true)
    // Any other format scores the saved lineup again, so the flag every lineup screen reads goes off with it.
    for (const next of ['dynasty', 'keeper']) {
      const left = nativeFormatPatch(next, settings, stored('redraft'))
      expect(lineupSetsItself({ leagueType: next, leagueVariant: left.leagueVariant, settings: left.settings }), next).toBe(false)
      expect((left.settings as { best_ball?: unknown }).best_ball, next).toBe(false)
    }
    expect(nativeFormatPatch('best_ball', settings, stored('redraft'))).toMatchObject({ bestBallMode: true, settings: { best_ball: true } })
  })

  it('a change of base (Redraft to Keeper) is a real change too: the base is fixed when the league is made', () => {
    const patch = nativeFormatPatch('keeper', kothSettings('redraft'), stored('redraft'))
    expect(patch.leagueVariant).toBe('keeper')
    expect(isKingOfTheHillLeague({ leagueType: 'keeper', leagueVariant: patch.leagueVariant, settings: patch.settings })).toBe(false)
  })

  it('every other league is written exactly as before', () => {
    expect(nativeFormatPatch('redraft', {}, { leagueType: 'redraft', leagueVariant: null }).leagueVariant).toBe('redraft')
    expect(nativeFormatPatch('redraft', {}, { leagueType: 'redraft', leagueVariant: 'pirate' }).leagueVariant).toBe('redraft')
    expect(nativeFormatPatch('keeper', {}).leagueVariant).toBe('keeper')
    // Other alias tags are never touched, on a King of the Hill league or any other.
    const tagged = { conceptRules: { concept: 'redraft', aliasTags: ['idp', 'king_of_the_hill', 'superflex'] } }
    expect((nativeFormatPatch('dynasty', tagged, stored('redraft')).settings.conceptRules as { aliasTags: string[] }).aliasTags).toEqual(['idp', 'superflex'])
    expect((nativeFormatPatch('dynasty', tagged, { leagueType: 'redraft', leagueVariant: null }).settings.conceptRules as { aliasTags: string[] }).aliasTags).toEqual(['idp', 'king_of_the_hill', 'superflex'])
  })
})

describe('confirming the type of a King of the Hill league', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    h.leagueUpdate.mockResolvedValue({})
    h.lock.mockResolvedValue(null)
  })

  it.each(['redraft', 'keeper'] as const)('🛑 confirmed as %s, its own base, it is still a King of the Hill league', async (base) => {
    h.leagueFindUnique.mockResolvedValue({
      id: 'L1', name: 'Crown League', season: 2026, platform: 'manual', ...stored(base),
      isDynasty: false, guillotineMode: false, survivorMode: false, bestBallMode: false, settings: kothSettings(base),
    })
    expect((await confirmLeagueType({ leagueId: 'L1', type: base, userId: 'u1' })).ok).toBe(true)
    const written = h.leagueUpdate.mock.calls[0]![0].data as { leagueVariant?: string; leagueType?: string; settings: Record<string, unknown> }
    expect(written.leagueVariant).toBe('king_of_the_hill')
    expect(written.leagueType).toBe(base)
    expect(isKingOfTheHillLeague(written)).toBe(true)
    expect(readKingOfTheHillRules(written.settings)).toEqual({ ...KOTH_DEFAULT_RULES, baseFormat: base, crownBonus: 15 })
    // Nothing about how the league runs changed, so the structure lock was never asked.
    expect(h.lock).not.toHaveBeenCalled()
  })
})

describe('the format a King of the Hill league renews in', () => {
  it.each(['redraft', 'keeper'] as const)('is its %s base, never the crown’s name', (base) => {
    const league = { ...stored(base), settings: kothSettings(base), isDynasty: false }
    expect(kingOfTheHillRenewalBase(league)).toBe(base)
    expect(resolveCurrentRenewalFormat(league)).toBe(base)
    expect(renewalKindFromSelection({ leagueVariant: league.leagueVariant, settings: league.settings, selectedType: resolveCurrentRenewalFormat(league), isDynasty: false }))
      .toBe(base === 'keeper' ? 'keeper_carry' : 'redraft_reset')
  })

  it('is untouched for every other league', () => {
    expect(kingOfTheHillRenewalBase({ leagueType: 'redraft', leagueVariant: null, settings: {} })).toBeNull()
    expect(kingOfTheHillRenewalBase({ leagueType: 'dynasty', leagueVariant: 'pirate', settings: {} })).toBeNull()
    expect(resolveCurrentRenewalFormat({ leagueType: 'redraft', leagueVariant: null, settings: {} })).toBe('redraft')
    expect(resolveCurrentRenewalFormat({ leagueType: 'keeper', leagueVariant: null, settings: {} })).toBe('keeper')
    expect(resolveCurrentRenewalFormat({ leagueType: 'dynasty', leagueVariant: 'dynasty', settings: {}, isDynasty: true })).toBe('dynasty')
  })
})

describe('renewing a King of the Hill league for next season', () => {
  const league = (base: Base, over: Record<string, unknown> = {}) => ({
    userId: 'commish', season: 2026, status: 'pre_draft', lifecycleState: 'offseason',
    lifecycleMetadata: { lastTransitionAt: '2026-01-10T00:00:00.000Z' },
    settings: kothSettings(base), ...stored(base), platform: 'manual', bestBallMode: false, isDynasty: false,
    sport: 'NFL', name: 'Crown League', scoring: 'ppr', waiverBudget: 100, leagueSize: 2,
    teams: [
      { id: 't1', teamName: 'Kings', ownerName: 'A', isOrphan: false, isCommissioner: true, wins: 11, losses: 3, pointsFor: 1900, platformUserId: 'u1', currentRank: null, avatarUrl: null },
      { id: 't2', teamName: 'Challengers', ownerName: 'B', isOrphan: false, isCommissioner: false, wins: 8, losses: 6, pointsFor: 1600, platformUserId: 'u2', currentRank: null, avatarUrl: null },
    ],
    ...over,
  })
  const post = async (body: Record<string, unknown>) => {
    const { POST } = await import('@/app/api/commissioner/leagues/[leagueId]/renew/route')
    return POST(new Request('http://localhost/api/commissioner/leagues/l1/renew', { method: 'POST', body: JSON.stringify(body) }) as never, { params: Promise.resolve({ leagueId: 'l1' }) })
  }
  const leagueWrites = () => h.leagueUpdate.mock.calls.map((call) => call[0].data as Record<string, unknown>)

  beforeEach(() => {
    vi.clearAllMocks()
    h.session.mockResolvedValue({ user: { id: 'commish' } })
    h.leagueUpdate.mockResolvedValue({ id: 'l1' })
    h.leagueSeasonFindUnique.mockResolvedValue(null)
    h.leagueSeasonUpsert.mockResolvedValue({ id: 'ls1' })
    h.redraftSeasonFindFirst.mockResolvedValue(null)
    h.teamUpdateMany.mockResolvedValue({ count: 0 })
    h.teamCount.mockResolvedValue(0)
    h.renewRedraft.mockResolvedValue({ ok: false, code: 'NO_SEASON', message: 'no season' })
  })

  it.each([
    ['redraft', 'keeper', 'Redraft'],
    ['redraft', 'dynasty', 'Redraft'],
    ['keeper', 'redraft', 'Keeper'],
    ['keeper', 'dynasty', 'Keeper'],
  ] as const)('🛑 a %s-based league asked to renew as %s is refused before anything is written', async (base, asked, label) => {
    h.leagueFindUnique.mockResolvedValue(league(base))
    const res = await post({ leagueType: asked })
    expect(res.status).toBe(400)
    const json = await res.json()
    expect(json.error).toBe('king_of_the_hill_format_locked')
    expect(json.message).toContain(`same ${label} league`)
    expect(h.leagueUpdate).not.toHaveBeenCalled()
    expect(h.renewRedraft).not.toHaveBeenCalled()
    expect(h.leagueSeasonUpsert).not.toHaveBeenCalled()
    expect(h.teamUpdateMany).not.toHaveBeenCalled()
  })

  it.each([
    ['redraft', {}],
    ['redraft', { leagueType: 'redraft' }],
    ['redraft', { leagueType: 'king_of_the_hill' }],
    ['keeper', {}],
    ['keeper', { leagueType: 'keeper' }],
  ] as const)('a %s-based league renewed with %j moves to next season and keeps the crown and its rules', async (base, body) => {
    h.leagueFindUnique.mockResolvedValue(league(base))
    const res = await post(body)
    expect(res.status, JSON.stringify(await res.clone().json())).toBe(200)
    const writes = leagueWrites()
    expect(writes.length).toBeGreaterThan(0)
    // No write names a variant or a type: the columns that say "King of the Hill on Redraft/Keeper" are left alone.
    for (const data of writes) {
      expect(data).not.toHaveProperty('leagueVariant')
      expect(data).not.toHaveProperty('leagueType')
      expect(data).not.toHaveProperty('isDynasty')
    }
    const season = writes.find((data) => data.season != null)!
    expect(season.season).toBe(2027)
    // The settings written back still hold the league's crown rules, the commissioner's edit included.
    const after = { ...stored(base), settings: season.settings }
    expect(isKingOfTheHillLeague(after)).toBe(true)
    expect(readKingOfTheHillRules(season.settings)).toEqual({ ...KOTH_DEFAULT_RULES, baseFormat: base, crownBonus: 15 })
    // A Redraft base resets rosters through the season engine; a Keeper base carries them.
    expect(h.renewRedraft.mock.calls.length).toBe(base === 'redraft' ? 1 : 0)
  })

  it('a plain Redraft league may still switch to Keeper at renewal, as before', async () => {
    h.leagueFindUnique.mockResolvedValue(league('redraft', { leagueVariant: 'redraft', settings: {} }))
    const res = await post({ leagueType: 'keeper' })
    expect(res.status).toBe(200)
    expect(leagueWrites().some((data) => data.leagueVariant === 'keeper')).toBe(true)
  })

  it('tells the renewal screen the league renews as its base, so it shows the type instead of asking', async () => {
    const { GET } = await import('@/app/api/commissioner/leagues/[leagueId]/renew/route')
    for (const base of ['redraft', 'keeper'] as const) {
      h.leagueFindUnique.mockResolvedValue(league(base, { zombieLeague: null }))
      const res = await GET(new Request('http://localhost/api/commissioner/leagues/l1/renew') as never, { params: Promise.resolve({ leagueId: 'l1' }) })
      expect(res.status).toBe(200)
      const json = await res.json()
      expect(json).toMatchObject({ kingOfTheHillBase: base, leagueType: base, nextSeason: 2027 })
    }
    h.leagueFindUnique.mockResolvedValue(league('redraft', { leagueVariant: null, settings: {}, zombieLeague: null }))
    const plain = await GET(new Request('http://localhost/api/commissioner/leagues/l1/renew') as never, { params: Promise.resolve({ leagueId: 'l1' }) })
    expect((await plain.json()).kingOfTheHillBase).toBeNull()
  })

  it('🛑 the button names the season the renewal opens: a Keeper league already moved on is renewed into it, not past it', async () => {
    const { GET } = await import('@/app/api/commissioner/leagues/[leagueId]/renew/route')
    // Closing 2026 built the 2027 season and moved the league onto it. The button used to offer 2028.
    h.leagueFindUnique.mockResolvedValue(league('keeper', { season: 2027, zombieLeague: null }))
    h.redraftSeasonFindFirst.mockImplementation(async ({ where }: { where: { season: number } }) =>
      where.season === 2027 ? { id: 's27', season: 2027, status: 'setup' } : where.season === 2026 ? { id: 's26', season: 2026 } : null)
    const read = async () => (await (await GET(new Request('http://localhost/api/commissioner/leagues/l1/renew') as never, { params: Promise.resolve({ leagueId: 'l1' }) })).json())
    expect((await read()).nextSeason).toBe(2027)
    const res = await post({})
    expect((await res.json()).nextSeason).toBe(2027)
  })
})
