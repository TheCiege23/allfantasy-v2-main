// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

/*
 * Weapons, bombs, ambushes and powers used to be SPENT for nothing: marked used, announced as active, and
 * applied by no engine. They are now refused without spending; serums — which really work — still go
 * through. The items POST route, which could spend any item (a serum included) with no effect, refuses too.
 */

const h = vi.hoisted(() => ({
  serum: vi.fn(async () => ({ id: 'a1', isValid: true, publicResponse: 'registered', privateResponse: 'ok', validationError: null })),
  revive: vi.fn(async () => ({ eligible: true, message: 'You will turn back into a Survivor when Week 3 is resolved.' })),
  itemUpdate: vi.fn(),
  itemFindFirst: vi.fn(),
  weapon: vi.fn(async () => ({ id: 'weapon-action', isValid: true, publicResponse: 'weapon used', privateResponse: null, validationError: null })),
  bomb: vi.fn(async () => ({ id: 'bomb-action', isValid: true, publicResponse: null, privateResponse: 'bomb armed', validationError: null })),
  ambush: vi.fn(async () => ({ id: 'ambush-action', isValid: true, publicResponse: 'ambush set', privateResponse: null, validationError: null })),
}))

vi.mock('next-auth', () => ({ getServerSession: vi.fn(async () => ({ user: { id: 'u1' } })) }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/league/league-access', () => ({ assertLeagueMember: vi.fn(async () => ({ ok: true })) }))
vi.mock('@/lib/zombie/serumEngine', () => ({ processSerumAction: h.serum, processRevive: h.revive }))
vi.mock('@/lib/zombie/weaponEngine', () => ({ processWeaponAction: h.weapon, processBombAction: h.bomb }))
vi.mock('@/lib/zombie/ambushEngine', () => ({ processAmbushFromChimmy: h.ambush }))
vi.mock('@/lib/zombie/ZombieHordeSitOutEngine', () => ({
  applyZombieHordeSitOutToChallenges: vi.fn(async () => ({ blocked: false })),
  nominateZombieHordeSitOut: vi.fn(),
}))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    zombieLeague: { findUnique: vi.fn(async () => ({ sport: 'NBA' })) },
    zombieTeamItem: { update: h.itemUpdate, findFirst: h.itemFindFirst },
    zombieChimmyAction: { create: vi.fn(async () => ({ id: 'x' })) },
    roster: { findFirst: vi.fn(async () => ({ id: 'R1' })) },
    zombieLeagueTeam: { findUnique: vi.fn(async () => ({ id: 'T1' })) },
  },
}))

import { handleZombieChimmyAction } from '@/lib/zombie/chimmyActionHandler'

beforeEach(() => vi.clearAllMocks())

describe('Chimmy zombie actions that have no effect this season', () => {
  it('routes weapon commands through the engine and points plain ambush requests to the picker', async () => {
    const weapon = await handleZombieChimmyAction('L1', 'u1', '@Chimmy use knife', 3)
    const ambush = await handleZombieChimmyAction('L1', 'u1', '@Chimmy ambush Brain Drain', 3)
    expect(weapon.ok).toBe(true)
    expect(ambush.ok).toBe(true)
    expect(ambush.privateMessage).toMatch(/Ambush/i)
    expect(h.weapon).toHaveBeenCalledTimes(1)
    expect(h.ambush).not.toHaveBeenCalled()
    expect(h.itemUpdate).not.toHaveBeenCalled()
  })

  it('the exact "ambush swap <team>" shortcut still goes through the ambush engine', async () => {
    const r = await handleZombieChimmyAction('L1', 'u1', '@Chimmy ambush swap Brain Drain', 3)
    expect(h.ambush).toHaveBeenCalledTimes(1)
    expect(r.ok).toBe(true)
  })

  it('a bomb goes through the bomb engine in every supported sport (no direct item writes)', async () => {
    const r = await handleZombieChimmyAction('L1', 'u1', '@Chimmy 💣 detonate bomb', 3)
    expect(h.bomb).toHaveBeenCalledTimes(1)
    expect(r.ok).toBe(true)
    expect(h.itemUpdate).not.toHaveBeenCalled()
  })

  it.each([
    ['@Chimmy activate dark whisper power'],
  ])('%s is refused without spending until its effect is implemented', async (cmd) => {
    const r = await handleZombieChimmyAction('L1', 'u1', cmd, 3)
    expect(r.ok).toBe(false)
    expect(r.error).toBe('not_active_this_season')
    expect(r.privateMessage).toContain('nothing was spent')
    expect(h.itemUpdate).not.toHaveBeenCalled()
  })

  it('a serum shield still goes through the real serum engine', async () => {
    const r = await handleZombieChimmyAction('L1', 'u1', '@Chimmy use serum protect myself', 3)
    expect(h.serum).toHaveBeenCalledTimes(1)
    expect(r.ok).toBe(true)
  })

  it('a revive request goes through the serum engine and reports the end-of-week revival', async () => {
    const r = await handleZombieChimmyAction('L1', 'u1', '@Chimmy revive', 3)
    expect(h.revive).toHaveBeenCalledWith('L1', 'u1', 3)
    expect(r.ok).toBe(true)
    expect(r.privateMessage).toContain('resolved')
    expect(r.publicMessage).toBeUndefined()
  })
})

describe('POST /api/zombie/items', () => {
  it.each([
    ['weapon_knife', 'tracked this season'],
    ['serum', '@Chimmy'],
  ])('refuses to spend a %s', async (itemType, hint) => {
    h.itemFindFirst.mockResolvedValue({ id: 'i1', itemType })
    const { POST } = await import('@/app/api/zombie/items/route')
    const res = await POST(
      new Request('http://localhost/api/zombie/items', {
        method: 'POST',
        body: JSON.stringify({ leagueId: 'L1', week: 3, itemType }),
      }),
    )
    expect(res.status).toBe(409)
    const body = await res.json()
    expect(body.code).toBe('not_active_this_season')
    expect(body.error).toContain(hint)
    expect(h.itemUpdate).not.toHaveBeenCalled()
  })
})
