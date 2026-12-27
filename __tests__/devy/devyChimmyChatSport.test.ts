/**
 * Chimmy's devy replies in league chat name the league's own pro league (owner, 2026-12-25). `@chimmy help` told every
 * NBA devy league about "pending devy→NFL transitions", and the rankings reply was headed with a football.
 *
 * And only the Devy commands are answered here (2026-12-27): every other question goes to general Chimmy.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ sport: 'NBA', oldRecord: null as Record<string, unknown> | null, asked: null as any, players: [] as unknown[] }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    devyLeague: { findUnique: async () => state.oldRecord },
    league: { findUnique: async () => ({ sport: state.sport, settings: {} }) },
    devyPlayer: { findMany: async (args: unknown) => { state.asked = args; return state.players } },
    redraftSeason: { findFirst: async () => ({ id: 's' }) },
    redraftRoster: { findFirst: async () => ({ id: 'r' }) },
    devyDevySlot: { findFirst: async () => null },
  },
}))
vi.mock('@/lib/devy/ncaabRosterPool', () => ({ currentNcaabRosterEvidence: async () => ({ athletes: [{ id: 'espn:ncaab:1' }] }) }))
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

const OLD_RECORD = { id: 'd', devySlots: 6, maxDevyPerTeam: 6, devyGradBehavior: 'move_to_taxi' }
beforeEach(() => { state.oldRecord = null; state.asked = null; state.players = [{ name: 'Sam Example', position: 'G', school: 'Example State' }] })

describe('an NBA devy league', () => {
  beforeEach(() => { state.sport = 'NBA' })
  it('help and rankings name basketball', async () => {
    const help = await reply('help')
    expect(help).toContain('your prospects turning pro in the NBA')
    expect(help).not.toMatch(/NFL/)
    expect(await reply('devy rankings')).toBe('🏀 Devy rankings, by recruiting rank\n1. Sam Example (G, Example State)')
    state.oldRecord = OLD_RECORD
    expect(await reply('help')).toContain('pending devy→NBA transitions for you')
    expect(await reply('devy rankings')).toMatch(/^🏀 Devy rankings/)
  })
  it('the rules reply names the NBA', async () => {
    state.oldRecord = OLD_RECORD
    const rules = await reply('devy rules')
    expect(rules).toContain('On NBA grad: **move_to_taxi**')
    expect(rules).not.toMatch(/NFL/)
  })
})

describe.each(['NFL', 'NCAAF'])('an %s devy league keeps its words', (sport) => {
  it('help, rankings and rules', async () => {
    state.sport = sport
    expect(await reply('help')).toContain('your prospects turning pro in the NFL')
    expect(await reply('devy rankings')).toMatch(/^🏈 Devy rankings, by average devy draft position/)
    state.oldRecord = OLD_RECORD
    expect(await reply('help')).toContain('pending devy→NFL transitions for you')
    expect(await reply('devy rankings')).toMatch(/^🏈 Devy rankings/)
    expect(await reply('devy rules')).toContain('On NFL grad: **move_to_taxi**')
  })
})

describe('only the Devy commands are answered here', () => {
  beforeEach(() => { state.sport = 'NFL' })
  const ask = (text: string) => processDevyLeagueChatInput('l', 'u', text)

  it.each([
    '@chimmy who should I start this week?',
    '@chimmy help me win this trade',
    '@chimmy can you help with my lineup',
    '@chimmy evaluate this trade: my 1st for his WR',
    '@chimmy evaluate prospect Sam Example',
    '@chimmy',
    'thanks @chimmy, that worked',
  ])('"%s" goes to general Chimmy', async (text) => {
    expect(await ask(text)).toBeNull()
  })

  it('in a league with the old record too, except a prospect it was asked to look up', async () => {
    state.oldRecord = OLD_RECORD
    expect(await ask('@chimmy who should I start this week?')).toBeNull()
    expect(await ask('@chimmy evaluate this trade')).toBeNull()
    expect(await reply('evaluate prospect Nobody')).toContain('No devy slot matched')
  })

  it('help lists commands that work, and says everything else is private', async () => {
    for (const word of ['help', 'Help!', 'devy help', 'commands']) expect(await reply(word)).toMatch(/only you see the answer\.$/)
    const commands = [...(await reply('help')).matchAll(/^• `@chimmy ([^`]+)`/gm)].map((m) => m[1])
    expect(commands).toEqual(['devy rules', 'taxi rules', 'draft format', 'devy rankings', 'rookie transition'])
  })
})

describe('rankings are the players this league can draft', () => {
  beforeEach(() => { state.sport = 'NFL' })
  it('from the draft board\'s own list, ranked players only, at the position asked for', async () => {
    await reply('devy rankings for WRs')
    expect(state.asked).toMatchObject({ where: { sport: 'NCAAF', devyEligible: true, graduatedToNFL: false, devyAdp: { not: null }, position: 'WR' }, orderBy: { devyAdp: 'asc' }, take: 10 })
    await reply('devy rankings please')
    expect(state.asked.where).not.toHaveProperty('position')
    state.sport = 'NBA'
    await reply('devy rankings pg')
    expect(state.asked).toMatchObject({ where: { sport: 'NCAAB', position: 'G', recruitingRanking: { not: null }, id: { in: ['espn:ncaab:1'] } } })
  })
  it('names nobody when there is nobody', async () => {
    state.players = []
    expect(await reply('devy rankings')).toBe('There are no ranked college players for this league yet.')
    expect(await reply('devy rankings te')).toBe('No ranked college players at TE in this league\'s pool.')
  })
})
