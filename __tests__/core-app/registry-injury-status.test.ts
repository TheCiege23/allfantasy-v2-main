/**
 * Injuries for a basketball, baseball or hockey starter.
 *
 * Lineups read injuries by Sleeper id. A player we know only by our own record of him has none, so a starter who was
 * Out kept his full projection on My Team and on the Matchup board. SYNTHETIC rows in the injury table's own shape.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ injuries: [] as Array<Record<string, unknown>>, wheres: [] as Array<Record<string, any>> }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    sportsInjury: {
      findMany: vi.fn(async (args: { where: Record<string, any> }) => {
        h.wheres.push(args.where)
        const names = new Set((args.where.playerName.in as string[]).map((n) => n.toLowerCase()))
        return h.injuries.filter((row) => row.sport === args.where.sport && names.has(String(row.playerName).toLowerCase()))
      }),
    },
  },
}))

import { readRegistryInjuryStatus, registryStatusKey } from '@/lib/core-app/registryInjuryStatus'

const injury = (over: Record<string, unknown>) => ({
  sport: 'NHL', playerName: 'David Pastrnak', status: 'Out', type: 'Upper Body', description: null, team: 'BOSTON BRUINS', position: 'RW',
  date: new Date(Date.now() - 86_400_000), fetchedAt: new Date(), expiresAt: new Date(Date.now() + 86_400_000), ...over,
})
const pasta = { id: 'rolling_insights:55', name: 'David Pastrnak', position: 'RW', team: 'BOSTON BRUINS' }

beforeEach(() => {
  h.injuries = []
  h.wheres = []
})

describe('readRegistryInjuryStatus', () => {
  it('finds his designation, filed under the id his roster uses', async () => {
    h.injuries = [injury({})]
    const details: string[] = []
    const out = await readRegistryInjuryStatus('nhl', [pasta], (id, detail) => details.push(`${id} ${detail}`))
    expect([...out]).toEqual([['rolling_insights:55', 'Out']])
    expect(details).toEqual(['rolling_insights:55 Upper Body'])
  })

  it('does not give him a namesake’s injury on another club', async () => {
    h.injuries = [injury({ team: 'VANCOUVER CANUCKS' })]
    expect((await readRegistryInjuryStatus('NHL', [pasta])).size).toBe(0)
  })

  it('asks for his own sport only, and asks nothing for a sport with no feed or a player with no name', async () => {
    h.injuries = [injury({ sport: 'NBA' })]
    expect((await readRegistryInjuryStatus('NHL', [pasta])).size).toBe(0)
    expect(h.wheres).toHaveLength(1)
    await readRegistryInjuryStatus('NCAAB', [pasta])
    await readRegistryInjuryStatus('NFL', [pasta])
    await readRegistryInjuryStatus('NHL', [{ ...pasta, name: ' ' }])
    expect(h.wheres).toHaveLength(1)
  })

  it('files him where no Sleeper id can collide with him', () => {
    expect(registryStatusKey('55')).toBe('roster:55')
  })
})
