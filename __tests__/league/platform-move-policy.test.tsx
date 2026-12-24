/**
 * Fantrax leagues may be followed on AllFantasy but not moved here (lib/league/platformMovePolicy.ts). Every path that
 * would run one on AllFantasy refuses before it writes, and no screen offers it. Other platforms are the control.
 */
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'

const h = vi.hoisted(() => ({
  league: {} as Record<string, unknown>,
  writeRoster: vi.fn(),
  waivers: vi.fn(),
  create: vi.fn(),
  importedLeagues: vi.fn(),
  prisma: {} as Record<string, any>,
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: h.prisma }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('next-auth', () => ({ getServerSession: vi.fn(async () => ({ user: { id: 'u1' } })) }))
vi.mock('next/navigation', () => ({ redirect: vi.fn(), notFound: vi.fn(), useRouter: () => ({ push: vi.fn() }) }))
vi.mock('@/lib/roster-engine/RosterEngineRegistry', async () => (await import('../dynasty-sim/rosterRegistryEsm')).buildEsmRosterRegistryModule())
vi.mock('@/lib/roster-engine/UnifiedRosterConfigService', () => ({ writeLeagueRosterConfig: h.writeRoster }))
vi.mock('@/lib/waiver-defaults/LeagueWaiverBootstrapService', () => ({ bootstrapLeagueWaiverSettings: h.waivers }))
vi.mock('@/lib/league-access', () => ({ resolveLeagueAccess: vi.fn(async () => ({ isMember: true })) }))
vi.mock('@/lib/league/commissionerAccess', () => ({ canCommissionerAct: vi.fn(async () => true), commissionerAccessResponse: vi.fn(async () => null) }))
vi.mock('@/lib/league/viewerTeams', () => ({ resolveViewingRoster: vi.fn(async () => null), listHeldTeams: vi.fn(async () => []), resolveActingRoster: vi.fn() }))
vi.mock('@/lib/redraft-creation/resolve-app-user-for-league', () => ({ resolveAppUserIdForLeagueCreate: vi.fn(async () => ({ ok: true, appUserId: 'u1' })) }))
vi.mock('@/lib/league-creation/canonical/executeCanonicalLeagueCreation', () => ({ executeCanonicalLeagueCreation: h.create }))
vi.mock('@/app/create-league/CreateLeaguePageClient', () => ({ CreateLeaguePageClient: (p: { importedLeagues?: unknown }) => { h.importedLeagues(p.importedLeagues); return null } }))

import { canMoveToAllFantasy } from '@/lib/league/platformMovePolicy'
import { checkNativeReadiness } from '@/lib/league/nativeReadiness'
import { convertImportedLeagueInPlace } from '@/lib/league/convertImportedLeagueInPlace'
import { readImportedTakeover } from '@/lib/zombie/importedTakeover'
import { persistC2CMultiSource } from '@/lib/league-import/c2cMultiSourceCommit'
import { NativeReadinessCard } from '@/components/league-home/NativeReadinessCard'
import { ImportedLeagueSwitchCard, SwitchingLeagueTeamCard } from '@/components/league-home/SwitchingLeagueCard'
import { C2CImportClient } from '@/app/import/c2c/C2CImportClient'

const REFUSAL = "Fantrax leagues can't switch to AllFantasy"
const NOW = new Date('2027-02-01T12:00:00Z')

beforeEach(() => {
  vi.clearAllMocks()
  h.league = {
    id: 'L', userId: 'u1', platform: 'fantrax', platformLeagueId: 'p-1', season: 2026, sport: 'NFL', settings: {}, leagueType: 'redraft',
    taxiSlots: 0, irSlots: 0, status: 'in_season', lifecycleState: null, lastSyncedAt: NOW, nativeConversion: null,
    zombieLeague: { id: 'z', status: 'external', season: 2026, universeId: 'uni', hordeTakeoverWeek: null },
  }
  Object.assign(h.prisma, {
    league: { findUnique: vi.fn(async () => h.league), findMany: vi.fn(async () => []), update: vi.fn(), count: vi.fn(async () => 0) },
    leagueTeam: { count: vi.fn(async () => 2), findMany: vi.fn(async () => []) },
    roster: { findMany: vi.fn(async () => []) },
    draftSession: { findFirst: vi.fn(async () => null) },
    futureDraftPick: { findMany: vi.fn(async () => []) },
    playerIdentityMap: { findMany: vi.fn(async () => []) },
    player: { findMany: vi.fn(async () => []) },
    leagueInvite: { findFirst: vi.fn(async () => null) },
    $transaction: vi.fn(),
  })
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('the rule', () => {
  it('stops Fantrax, however it is spelled, and nobody else', () => {
    for (const p of ['fantrax', 'Fantrax', ' FANTRAX ']) expect(canMoveToAllFantasy(p)).toBe(false)
    for (const p of ['sleeper', 'espn', 'yahoo', 'mfl', 'fleaflicker', 'manual', null]) expect(canMoveToAllFantasy(p)).toBe(true)
  })
})

describe('the in-place switch', () => {
  it('readiness gives the one reason, and no checklist the commissioner could work through for nothing', async () => {
    const report = await checkNativeReadiness(h.prisma as never, 'L', NOW)
    expect(report).toMatchObject({ status: 'blocked', platformLabel: 'Fantrax' })
    expect(report?.items).toEqual([{ code: 'platform_not_allowed', severity: 'blocker', title: REFUSAL, action: expect.stringContaining('on Fantrax') }])
  })

  it.each([
    ['the commissioner’s switch', undefined],
    ['the imported Zombie takeover, which excuses a season in progress', { season: 2026, lastSettledWeek: 3, activate: vi.fn() }],
  ])('refuses %s before anything is written', async (_name, cutover) => {
    await expect(convertImportedLeagueInPlace(h.prisma as never, { leagueId: 'L', userId: 'u1', now: NOW }, cutover)).rejects.toMatchObject({
      blockers: [expect.objectContaining({ code: 'platform_not_allowed' })],
    })
    for (const write of [h.writeRoster, h.waivers, h.prisma.league.update, h.prisma.$transaction]) expect(write).not.toHaveBeenCalled()
  })

  it('the Zombie takeover panel says why up front', async () => {
    expect((await readImportedTakeover('L', 'u1'))?.blocker).toContain(REFUSAL)
    h.league.platform = 'sleeper'
    expect((await readImportedTakeover('L', 'u1'))?.blocker).not.toContain("can't switch")
  })
})

describe('the mid-season switch', () => {
  it('has nothing to show on a Fantrax league, and still shows on a Sleeper one', async () => {
    const { GET } = await import('@/app/api/leagues/[leagueId]/switching/route')
    const get = async () => (await GET(new Request('http://localhost'), { params: Promise.resolve({ leagueId: 'L' }) })).json()
    expect(await get()).toEqual({ applies: false })
    h.league.platform = 'sleeper'
    expect(await get()).toMatchObject({ applies: true, seasonInProgress: true })
  })
})

describe('building a new league from imported rosters', () => {
  const source = (provider: string, side: 'pro' | 'college') => ({ provider, side, sourceId: `${side}-1`, rosterDepth: 'all' }) as never
  const post = async (pro: string, college: string) => {
    const { POST } = await import('@/app/api/leagues/import/c2c-commit/route')
    return POST(new Request('http://localhost/api/leagues/import/c2c-commit', {
      method: 'POST', body: JSON.stringify({ sources: [source(pro, 'pro'), source(college, 'college')], leagueName: 'X', sport: 'NFL' }),
    }) as never)
  }

  it.each([['sleeper', 'fantrax'], ['fantrax', 'mfl']])('the route refuses %s + %s before either source is read', async (pro, college) => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const res = await post(pro, college)
    expect(res.status).toBe(409)
    expect(await res.json()).toMatchObject({ code: 'PLATFORM_NOT_ALLOWED', error: expect.stringContaining(REFUSAL) })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('the writer refuses too, whoever calls it', async () => {
    await expect(persistC2CMultiSource({
      appUserId: 'u1', leagueName: 'X', sport: 'NFL', draftType: 'c2c_snake', scoringPreset: 'ppr', merged: [{}] as never,
      proSource: source('sleeper', 'pro'), collegeSource: source('fantrax', 'college'),
    })).rejects.toThrow(REFUSAL)
    expect(h.create).not.toHaveBeenCalled()
  })
})

describe('saving a league’s rules as a template for a new league', () => {
  const save = async () => {
    const { POST } = await import('@/app/api/leagues/templates/from-league/route')
    return POST(new Request('http://t/api/leagues/templates/from-league', { method: 'POST', body: JSON.stringify({ leagueId: 'L' }) }) as never)
  }
  beforeEach(() => {
    Object.assign(h.prisma, {
      dynastyLeagueConfig: { findUnique: vi.fn(async () => null) },
      leagueWaiverSettings: { findUnique: vi.fn(async () => null) },
      leagueTemplate: { create: vi.fn(async ({ data }: { data: { name: string } }) => ({ id: 't1', description: null, payload: {}, name: data.name })) },
    })
    // Prisma returns only the selected columns, so a check on a column nobody selected must fail here too.
    h.prisma.league.findFirst = vi.fn(async ({ select }: { select: Record<string, unknown> }) =>
      Object.fromEntries(Object.entries({ ...h.league, name: 'RTG', leagueSize: 12 }).filter(([key]) => key in select)))
  })

  it('refuses a Fantrax league and stores nothing', async () => {
    const res = await save()
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: "Fantrax leagues can't be saved as a template for a new AllFantasy league.", code: 'PLATFORM_NOT_ALLOWED' })
    expect(h.prisma.leagueTemplate.create).not.toHaveBeenCalled()
  })

  it.each(['sleeper', 'manual'])('still saves a %s league', async (platform) => {
    h.league.platform = platform
    const res = await save()
    expect(res.status).toBe(200)
    expect(h.prisma.leagueTemplate.create).toHaveBeenCalledTimes(1)
  })
})

describe('the transfer page’s route', () => {
  it('does not promise Fantrax is coming, and still does for a platform that may move', async () => {
    const { POST, GET } = await import('@/app/api/league/transfer/route')
    const post = async (platform: string) => (await POST(new Request('http://localhost', { method: 'POST', body: JSON.stringify({ platform, leagueId: '1', options: {} }) }) as never)).json()
    const get = async (platform: string) => (await GET(new Request(`http://localhost/?platform=${platform}&leagueId=1`) as never)).json()
    expect((await post('fantrax')).message).toContain(REFUSAL)
    expect((await get('fantrax')).message).toContain(REFUSAL)
    expect((await post('espn')).message).toContain('coming soon')
    expect((await get('espn')).message).toContain('coming soon')
  })
})

describe('the screens', () => {
  const json = (body: unknown) => Promise.resolve({ ok: true, status: 200, json: async () => body })

  it('the Commissioner and Team tabs draw no switch card for a Fantrax league', async () => {
    const report = await checkNativeReadiness(h.prisma as never, 'L', NOW)
    const fetchMock = vi.fn((url: string) => json(url.endsWith('/switching') ? { applies: false } : report))
    vi.stubGlobal('fetch', fetchMock)
    const { container } = render(<><ImportedLeagueSwitchCard leagueId="L" offseasonCard={<NativeReadinessCard leagueId="L" />} /><SwitchingLeagueTeamCard leagueId="L" /></>)
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/leagues/L/native-readiness', expect.anything()))
    await waitFor(() => expect(container.innerHTML).toBe(''))
  })

  it('the create page lists other imports to move, never a Fantrax one', async () => {
    h.prisma.league.findMany.mockResolvedValue([
      { id: 'a', name: 'Mine', platform: 'sleeper', sport: 'NFL' }, { id: 'b', name: 'RTG', platform: 'fantrax', sport: 'NCAAF' },
    ])
    const { default: CreateLeaguePage } = await import('@/app/create-league/page')
    render(await CreateLeaguePage({ searchParams: Promise.resolve({}) }))
    expect(h.importedLeagues).toHaveBeenCalledWith([{ id: 'a', name: 'Mine', sport: 'NFL' }])
  })

  it('the Campus to Canton page keeps connecting two imports, and drops the merge that needs Fantrax', async () => {
    vi.stubGlobal('fetch', vi.fn(() => json({ imports: [] })))
    render(<C2CImportClient />)
    expect(await screen.findByText('Connect imported leagues')).toBeTruthy()
    expect(screen.queryByText('Preview merge')).toBeNull()
  })

  it('the League Transfer pages do not offer to move a Fantrax league', async () => {
    const { default: LeagueTransferPage } = await import('@/app/league-transfer/page')
    render(<LeagueTransferPage />)
    const tile = screen.getByText('Fantrax').closest('button')!
    expect(tile.textContent).toContain('Fantrax leagues stay on Fantrax')
    expect(tile.textContent).not.toMatch(/soon/i)
    expect(screen.getByText('MFL').closest('button')!.textContent).toMatch(/soon/i)
    const { TOOL_CONFIG } = await import('@/lib/seo-landing/config')
    expect(TOOL_CONFIG['league-transfer'].description).toContain('Sleeper')
    expect(TOOL_CONFIG['league-transfer'].description).not.toContain('Fantrax')
  })
})
