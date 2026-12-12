// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

/*
 * The generated rules doc's Whisperer section says how the role is chosen. Every Zombie sport OFFERS it since
 * 2026-12-12 (NFL only before); other sports showed a bare "Selection mode: random".
 */

const h = vi.hoisted(() => ({ z: vi.fn() }))
vi.mock('@/lib/prisma', () => {
  const model = (name: string) => new Proxy({}, { get: (_t, method: string) => async (args: { data?: unknown }) => {
    if (name === 'zombieLeague' && method === 'findUnique') return h.z()
    if (method === 'create') return args?.data ?? {}
    if (method === 'findMany') return []
    return null
  } })
  return { prisma: new Proxy({}, { get: (_t, prop: string) => model(prop) }) }
})

import { generateRulesDocument } from '@/lib/zombie/rulesDocGenerator'

const league = (o: Record<string, unknown>) => ({ id: 'Z', leagueId: 'L', name: 'Test', sport: 'NBA', whispererCount: 1, experienceMode: 'enhanced',
  whispererSelectionMode: 'random', whispererAmbushCount: 3, whispererIsPublic: true, isPaid: false, currentWeek: 1, universeId: null, teamCount: 12, ...o })
const whispererSection = async () => (await generateRulesDocument('Z')).sectionWhisperer

beforeEach(() => vi.clearAllMocks())

describe('rules doc: how the Whisperer is chosen', () => {
  it('tells an NBA league the role is offered, 24 hours each, in one random order', async () => {
    h.z.mockResolvedValue(league({}))
    const text = await whispererSection()
    expect(text).toContain('Independent randomized offers, 24 hours each, in one random order separate from the draft order. If everyone declines, the commissioner reviews the draw.')
    expect(text).not.toContain('Selection mode:')
    expect(text).not.toContain('second seat')
  })
  it('says veterans come first when the league is set to veteran priority', async () => {
    h.z.mockResolvedValue(league({ sport: 'SOCCER', whispererSelectionMode: 'veteran_priority' }))
    expect(await whispererSection()).toContain('24 hours each: veterans (managers who finished a prior season here) first, then every other manager.')
  })
  it('explains the second seat in a two-Whisperer NHL league', async () => {
    h.z.mockResolvedValue(league({ sport: 'NHL', whispererCount: 2 }))
    expect(await whispererSection()).toContain('Once the first Whisperer accepts, the second seat is offered down the same order; if nobody takes it, the league plays with one Whisperer.')
  })
  it('[control] NFL keeps its 2025 wording', async () => {
    h.z.mockResolvedValue(league({ sport: 'NFL' }))
    expect(await whispererSection()).toContain('Independent randomized offers, 24 hours each: veterans (managers who finished a prior season here) first, then every other manager.')
  })
})
