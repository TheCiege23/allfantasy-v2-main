/**
 * Chimmy's devy replies in league chat name the league's own pro league (owner, 2026-12-25). `@chimmy help` told every
 * NBA devy league about "pending devy→NFL transitions", and the rankings reply was headed with a football.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ sport: 'NBA', oldRecord: null as Record<string, unknown> | null }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    devyLeague: { findUnique: async () => state.oldRecord },
    league: { findUnique: async () => ({ sport: state.sport }) },
  },
}))
vi.mock('@/lib/devy/DevyLeagueConfig', () => ({ isDevyLeague: async () => true }))
vi.mock('@/lib/commissioner/permissions', () => ({ isCommissioner: async () => false }))
vi.mock('@/lib/devy/ai/devyChimmy', async () => {
  const real = await vi.importActual<typeof import('@/lib/devy/ai/devyChimmy')>('@/lib/devy/ai/devyChimmy')
  return {
    getDevyChimmyHelpText: real.getDevyChimmyHelpText,
    evaluateDevyProspect: vi.fn(),
    generateImportSummary: vi.fn(),
    getDevyRankings: async () => ({ entries: [{ rank: 1, name: 'Sam Example', school: 'Example State', classYear: null, grade: 'A', note: 'note' }] }),
  }
})

import { processDevyLeagueChatInput } from '@/lib/devy/devyChimmyLeagueChat'

async function reply(command: string): Promise<string> {
  const r = await processDevyLeagueChatInput('l', 'u', `@chimmy ${command}`)
  if (r?.outcome !== 'post_user_and_chimmy') throw new Error(`no public reply to "${command}"`)
  return r.chimmyMessages[0].text
}

beforeEach(() => { state.oldRecord = null })

describe('an NBA devy league', () => {
  beforeEach(() => { state.sport = 'NBA' })
  it('help and rankings name basketball', async () => {
    const help = await reply('help')
    expect(help).toContain('pending devy→NBA transitions for you')
    expect(help).not.toMatch(/NFL/)
    expect(await reply('devy rankings')).toMatch(/^🏀 Devy rankings/)
  })
  it('the rules reply names the NBA', async () => {
    state.oldRecord = { id: 'd', devySlots: 6, maxDevyPerTeam: 6, devyGradBehavior: 'move_to_taxi' }
    const rules = await reply('devy rules')
    expect(rules).toContain('On NBA grad: **move_to_taxi**')
    expect(rules).not.toMatch(/NFL/)
  })
})

describe.each(['NFL', 'NCAAF'])('an %s devy league keeps its words', (sport) => {
  it('help, rankings and rules', async () => {
    state.sport = sport
    expect(await reply('help')).toContain('pending devy→NFL transitions for you')
    expect(await reply('devy rankings')).toMatch(/^🏈 Devy rankings/)
    state.oldRecord = { id: 'd', devySlots: 6, maxDevyPerTeam: 6, devyGradBehavior: 'move_to_taxi' }
    expect(await reply('devy rules')).toContain('On NFL grad: **move_to_taxi**')
  })
})
