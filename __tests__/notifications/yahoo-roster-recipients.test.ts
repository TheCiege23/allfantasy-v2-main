/**
 * Player news and injury alerts for managers whose league is on Yahoo.
 *
 * No table of ours holds a Yahoo player id, so these rosters were never searched and their managers were told nothing.
 * The import now writes our own id for every player it identifies: `sleeper:<id>` in football, `rolling_insights:<id>`
 * in basketball, baseball and hockey.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ rosters: [] as Array<Record<string, unknown>>, asked: [] as unknown[][] }))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    redraftRosterPlayer: { findMany: vi.fn(async () => []) },
    userProfile: { findMany: vi.fn(async () => []) },
    // Stands in for the JSON search: a platform's rosters that hold exactly the id asked for.
    $queryRawUnsafe: vi.fn(async (_sql: string, platform: string, sport: string, ids: string) => {
      h.asked.push([platform, sport, ids])
      const [id] = JSON.parse(ids) as string[]
      return h.rosters.filter((r) => r.platform === platform && r.sport === sport && (r.playerData as { players: string[] }).players.includes(id!))
    }),
  },
}))

import { importedRosterPlayerId, resolvePlayerNewsRecipients, type ResolvedPlayerIdentity } from '@/lib/notifications/playerNewsRecipients'

const player = (sport: string, over: Partial<ResolvedPlayerIdentity> = {}): ResolvedPlayerIdentity => ({
  identityId: 'i1', sport, canonicalName: 'A Player', currentTeam: null, sleeperId: null, rollingInsightsId: null,
  cfbdId: null, fantraxId: null, espnId: null, mflId: null, fleaflickerId: null, ...over,
} as ResolvedPlayerIdentity)
const roster = (sport: string, players: string[]) => ({ platform: 'yahoo', sport, leagueId: 'L1', platformUserId: '466.l.1.t.1', playerData: { players }, seasonRosterId: 'season-roster' })
const claimed = new Map([['season-roster', 'manager']])

beforeEach(() => {
  h.rosters = []
  h.asked = []
})

describe('importedRosterPlayerId', () => {
  it('spells a player the way each platform’s rosters do', () => {
    // His Sleeper id is the NBA one; `sleeperId` is the football column and never his.
    const star = player('NBA', { sleeperId: '9', sleeperNbaId: '1', espnId: ' 22 ', rollingInsightsId: '812' })
    expect(['sleeper', 'espn', 'fantrax', 'yahoo', 'cbs'].map((p) => importedRosterPlayerId(p, star))).toEqual([
      '1', '22', null, 'rolling_insights:812', null,
    ])
    expect(importedRosterPlayerId('yahoo', player('NFL', { sleeperId: '4984', rollingInsightsId: '812' }))).toBe('sleeper:4984')
    expect(importedRosterPlayerId('yahoo', player('NCAAF', { sleeperId: '4984', rollingInsightsId: '812' }))).toBeNull()
  })
})

describe('who hears about a player', () => {
  it.each([
    ['NFL', { sleeperId: '4984' }, 'sleeper:4984'],
    ['NBA', { rollingInsightsId: '812' }, 'rolling_insights:812'],
    ['MLB', { rollingInsightsId: '812' }, 'rolling_insights:812'],
    ['NHL', { rollingInsightsId: '812' }, 'rolling_insights:812'],
  ])('%s: the Yahoo manager who rosters him', async (sport, ids, stored) => {
    h.rosters = [roster(sport, ['466.p.1', stored])]
    const out = await resolvePlayerNewsRecipients(player(sport, ids), claimed)
    expect([...out.byUser]).toEqual([['manager', ['L1']]])
    expect(out.unsearchedPlatforms).not.toContain('yahoo')
    expect((await resolvePlayerNewsRecipients(player(sport, ids), new Map())).byUser.size).toBe(0)
  })

  it('not the manager who rosters somebody else under the same digits', async () => {
    h.rosters = [roster('NBA', ['812', '466.p.812', 'sleeper:812'])]
    expect((await resolvePlayerNewsRecipients(player('NBA', { rollingInsightsId: '812' }), claimed)).byUser.size).toBe(0)
  })

  it('says Yahoo was not searched when our record of him has no id its rosters could hold', async () => {
    const out = await resolvePlayerNewsRecipients(player('NBA', { espnId: '22' }), claimed)
    expect(out.unsearchedPlatforms).toContain('yahoo')
    expect(h.asked.map(([platform]) => platform)).toEqual(['espn'])
  })
})
