/**
 * The King of the Hill notes beside a trade read the league's own crown record: who wears it, whether that is
 * you, and this league's bonus and number of released players. Runs the real `buildTradeContextNotes`
 * against a fake database, with the crown status stubbed at the service.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ league: {} as Record<string, unknown>, status: null as unknown, statusFails: false }))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/king-of-the-hill/service', () => ({
  readKingOfTheHillStatus: async () => {
    if (h.statusFails) throw new Error('database connection lost')
    return h.status
  },
}))
vi.mock('@/lib/core-app/byeWeeks', () => ({
  getByeWeeks: async () => ({ byWeek: new Map<number, string[]>(), weeksCovered: [1], season: 2026 }),
}))
vi.mock('@/lib/prisma', () => {
  const empty = (method: string) => async () => (method === 'findMany' || method === 'groupBy' ? [] : method === 'count' ? 0 : null)
  const row = { id: 'roster-1', redraftRosterId: 'mine', playerData: { players: ['p1', 'p2'] } }
  const overrides: Record<string, Record<string, unknown>> = {
    league: { findUnique: async () => ({ ...h.league }) },
    leagueTeam: { findFirst: async () => ({ platformUserId: 'me', externalId: '1' }) },
    roster: { findFirst: async () => row, findUnique: async () => row },
  }
  const prisma = new Proxy({}, {
    get: (_t, model: string) => new Proxy({}, { get: (_m, method: string) => overrides[model]?.[method] ?? empty(method) }),
  })
  return { prisma, default: prisma }
})

import { buildTradeContextNotes } from '@/lib/trade-intel/tradeContextNotes'

const notes = async () => (await buildTradeContextNotes({
  leagueId: 'L', userId: 'me',
  give: [{ name: 'Give Guy', position: 'WR', team: 'DAL' }],
  get: [{ name: 'Get Guy', position: 'RB', team: 'PHI' }],
})).formatNotes.join('\n')
const status = (over: Record<string, unknown> = {}) => ({ king: { rosterId: 'theirs', teamName: 'Team Rival' }, champion: null, history: [{}], ...over })
function league(week: number, setup: Record<string, unknown> = {}, platform = 'manual') {
  h.league = {
    id: 'L', starters: ['QB', 'RB', 'RB', 'WR', 'WR', 'TE', 'FLEX'], season: 2026, sport: 'NFL', platform,
    leagueType: 'redraft', leagueVariant: 'king_of_the_hill', isDynasty: false, keeperCount: null, keeperCostSystem: null, keeperRoundPenalty: null,
    settings: {
      leg: week, playoff_week_start: 15,
      // As the create page saves it: the base format, with King of the Hill kept as its tag.
      conceptRules: { concept: 'redraft', aliasTags: ['king_of_the_hill'] },
      conceptSetup: { kingOfTheHill: { baseFormat: 'redraft', ...setup } },
    },
  }
}

beforeEach(() => {
  h.status = status()
  h.statusFails = false
  league(5)
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('no network in this test') }))
})

describe('King of the Hill trade notes', () => {
  it('names the King to everyone else, with the league’s own bonus and releases', async () => {
    league(5, { crownBonus: 15, dropCount: 2 })
    const text = await notes()
    expect(text).toContain('Team Rival holds the crown and the +15')
    expect(text).toContain('puts 2 players of theirs on waivers')
    expect(text).not.toContain('You are wearing the crown')
  })

  it('tells the King it is their crown', async () => {
    h.status = status({ king: { rosterId: 'mine', teamName: 'Team Me' } })
    const text = await notes()
    expect(text).toContain('You are wearing the crown')
    expect(text).not.toContain('Team Me holds')
  })

  it('says nobody wears it before the first week is decided', async () => {
    h.status = status({ king: null, history: [] })
    const text = await notes()
    expect(text).toContain('Nobody wears the crown yet')
    expect(text).not.toMatch(/(Team Rival|The King) holds the crown|You are wearing/)
  })

  it('stops talking about losing players in playoffs that do not take any, and says so when they do', async () => {
    league(15)
    expect(await notes()).toContain('nothing lands on waivers')
    league(15, { playoffDrops: true })
    expect(await notes()).toContain('puts 3 players of theirs on waivers')
  })

  it('has no crown to talk about once the champion is crowned', async () => {
    league(17)
    h.status = status({ champion: { rosterId: 'theirs', teamName: 'Team Rival' } })
    expect(await notes()).not.toMatch(/(Team Rival|The King) holds the crown|wearing the crown|Nobody wears/)
  })

  it('still writes the challenger’s note, without a name, when the record is missing or cannot be read', async () => {
    h.statusFails = true
    expect(await notes()).toContain('The King holds the crown and the +10')
    // A league run on another site keeps no crown record here, which is not the same as nobody wearing it.
    h.statusFails = false
    h.status = status({ king: null, history: [] })
    league(5, {}, 'sleeper')
    expect(await notes()).toContain('The King holds the crown and the +10')
  })
})
