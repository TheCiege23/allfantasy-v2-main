// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

/*
 * "@Chimmy whisperer accept|decline" answers the Whisperer offer from chat. Offers run in every Zombie sport since
 * 2026-12-12 (NFL only before), so the command does too; bash and maul decisions stay NFL-only.
 */

const h = vi.hoisted(() => ({ z: vi.fn(), rows: vi.fn(), respond: vi.fn() }))
vi.mock('@/lib/zombie/serumEngine', () => ({ processSerumAction: vi.fn(), processRevive: vi.fn() }))
vi.mock('@/lib/zombie/weaponEngine', () => ({ processWeaponAction: vi.fn(), processBombAction: vi.fn() }))
vi.mock('@/lib/zombie/ambushEngine', () => ({ processAmbushFromChimmy: vi.fn() }))
vi.mock('@/lib/zombie/ZombieHordeSitOutEngine', () => ({ applyZombieHordeSitOutToChallenges: vi.fn(), nominateZombieHordeSitOut: vi.fn() }))
vi.mock('@/lib/zombie/beta2025RoleWorkflows', () => ({ respondBetaRoleWorkflow: h.respond }))
vi.mock('@/lib/prisma', () => ({ prisma: { zombieLeague: { findUnique: h.z }, zombieRoleWorkflow: { findMany: h.rows } } }))

import { handleZombieChimmyAction } from '@/lib/zombie/chimmyActionHandler'

beforeEach(() => {
  vi.resetAllMocks()
  h.rows.mockResolvedValue([{ id: 'offer', state: { index: 2 } }])
  h.respond.mockResolvedValue({ ok: true })
})

describe('@Chimmy whisperer accept / decline', () => {
  it.each(['NBA', 'NHL', 'MLB', 'NCAAF', 'NCAAB', 'SOCCER', 'NFL'])('answers a %s Whisperer offer, the first seat or the second', async sport => {
    h.z.mockResolvedValue({ id: 'Z', sport })
    const r = await handleZombieChimmyAction('L1', 'u1', '@Chimmy whisperer accept', 3)
    expect(r.ok).toBe(true)
    expect(h.rows).toHaveBeenCalledWith({ where: expect.objectContaining({ zombieLeagueId: 'Z', actorUserId: 'u1', status: 'pending',
      kind: { in: ['initial_offer', 'second_offer'] } }) })
    expect(h.respond).toHaveBeenCalledWith('L1', 'offer', 'u1', 'accept', 2)
  })

  it('keeps bashing and mauling decisions NFL-only', async () => {
    h.z.mockResolvedValue({ id: 'Z', sport: 'NBA' })
    for (const command of ['@Chimmy bashing infect', '@Chimmy mauling accept']) {
      expect(await handleZombieChimmyAction('L1', 'u1', command, 3)).toMatchObject({ ok: false, error: 'unsupported_policy' })
    }
    expect(h.rows).not.toHaveBeenCalled(); expect(h.respond).not.toHaveBeenCalled()
  })

  it('[control] an NFL bashing decision still goes through', async () => {
    h.z.mockResolvedValue({ id: 'Z', sport: 'NFL' })
    await handleZombieChimmyAction('L1', 'u1', '@Chimmy bashing spare', 3)
    expect(h.rows).toHaveBeenCalledWith({ where: expect.objectContaining({ kind: { in: ['survivor_bash', 'whisperer_bash'] } }) })
    expect(h.respond).toHaveBeenCalledWith('L1', 'offer', 'u1', 'spare', 2)
  })
})
