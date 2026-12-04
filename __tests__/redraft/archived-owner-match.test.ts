/**
 * 2026-12-03 (owner): a league whose earlier seasons came from an import stores PROVIDER owner ids in
 * `LeagueSeason.teamRecords`, so they never matched the native rosters (AllFantasy user ids) and the playoff story
 * had no history angles there. They are now matched through stored manager links, then a unique team name, and
 * never guessed at when the links disagree.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/prisma', () => ({ prisma: {} }))

import { matchArchivedOwners, type ManagerIdentityLinks } from '@/lib/redraft/archivedOwnerMatch'
import { loadLeagueHistory } from '@/lib/redraft/playoffStoryline'

const links = (over: Partial<ManagerIdentityLinks> = {}): ManagerIdentityLinks => ({
  currentTeams: [
    { ownerId: 'af-1', teamName: 'Bench Mob' },
    { ownerId: 'af-2', teamName: 'Steady Eddies' },
    { ownerId: 'af-3', teamName: 'Rally Caps' },
    { ownerId: 'af-4', teamName: 'Cold Feet' },
  ],
  leagueTeams: [],
  platformIdentities: [],
  profiles: [],
  ...over,
})

describe('matching an imported season’s owners to this season’s managers', () => {
  it('through the league’s claimed LeagueTeam, a PlatformIdentity, or the profile’s Sleeper link', () => {
    const out = matchArchivedOwners(
      [{ ownerId: 'sl-1' }, { ownerId: 'sl-2' }, { ownerId: 'sl-3' }, { ownerId: 'af-4' }],
      links({
        leagueTeams: [{ platformUserId: 'sl-1', claimedByUserId: 'af-1' }, { platformUserId: 'sl-9', claimedByUserId: null }],
        platformIdentities: [{ platformUserId: 'sl-2', userId: 'af-2' }],
        profiles: [{ sleeperUserId: 'sl-3', userId: 'af-3' }],
      }),
    )
    // A native archive's owner id is already a user id and is kept.
    expect(out).toEqual(['af-1', 'af-2', 'af-3', 'af-4'])
  })

  it('links that agree are one answer; links that disagree are no answer, and the name is NOT tried then', () => {
    const agree = links({ leagueTeams: [{ platformUserId: 'sl-1', claimedByUserId: 'af-1' }], profiles: [{ sleeperUserId: 'sl-1', userId: 'af-1' }] })
    expect(matchArchivedOwners([{ ownerId: 'sl-1', teamName: 'Whatever' }], agree)).toEqual(['af-1'])
    const disagree = links({ leagueTeams: [{ platformUserId: 'sl-1', claimedByUserId: 'af-1' }], profiles: [{ sleeperUserId: 'sl-1', userId: 'af-2' }] })
    expect(matchArchivedOwners([{ ownerId: 'sl-1', teamName: 'Bench Mob' }], disagree)).toEqual([null])
    // A provider id on two of this league's teams cannot say which one.
    const twoTeams = links({ leagueTeams: [{ platformUserId: 'sl-1', claimedByUserId: 'af-1' }, { platformUserId: 'sl-1', claimedByUserId: 'af-2' }] })
    expect(matchArchivedOwners([{ ownerId: 'sl-1' }], twoTeams)).toEqual([null])
  })

  it('falls back to the team name only when it is unique in that season AND this season', () => {
    const rows = [
      { ownerId: 'sl-1', teamName: '  bench   MOB ' },
      { ownerId: 'sl-2', teamName: 'Twins' },
      { ownerId: 'sl-3', teamName: 'Twins' },
      { ownerId: 'sl-4', teamName: 'Gone Team' },
      { ownerId: 'sl-5', teamName: 'Cold Feet' },
    ]
    const current = links({ currentTeams: [...links().currentTeams, { ownerId: 'af-5', teamName: 'Cold Feet' }] })
    expect(matchArchivedOwners(rows, current)).toEqual(['af-1', null, null, null, null])
  })

  it('two rows of one season that land on one manager are both dropped', () => {
    const l = links({ platformIdentities: [{ platformUserId: 'sl-1', userId: 'af-1' }] })
    expect(matchArchivedOwners([{ ownerId: 'sl-1' }, { ownerId: 'sl-x', teamName: 'Bench Mob' }], l)).toEqual([null, null])
  })
})

describe('the story’s league history reads them', () => {
  const prisma = (over: Record<string, unknown> = {}) => ({
    redraftSeason: { findMany: vi.fn(async () => []) },
    leagueSeason: { findMany: vi.fn(async () => [
      { season: 2025, teamRecords: [
        { ownerId: 'sl-1', teamName: 'Old Name', isChampion: true, isRunnerUp: false, wins: 11, losses: 3, ties: 0, pointsFor: 1600, pointsAgainst: 1, rosterId: 1, managerName: 'a' },
        { ownerId: 'sl-2', teamName: 'Steady Eddies', isChampion: false, isRunnerUp: true, wins: 9, losses: 5, ties: 0, pointsFor: 1500, pointsAgainst: 1, rosterId: 2, managerName: 'b' },
        { ownerId: 'sl-3', teamName: 'Rally Caps', isChampion: false, wins: 6, losses: 8, ties: 0, pointsFor: 1300, pointsAgainst: 1, rosterId: 3, managerName: 'c' },
        { ownerId: 'sl-4', teamName: 'Cellar', isChampion: false, wins: 2, losses: 12, ties: 0, pointsFor: 1000, pointsAgainst: 1, rosterId: 4, managerName: 'd' },
      ] },
    ]) },
    leagueTeam: { findMany: vi.fn(async () => [{ platformUserId: 'sl-1', claimedByUserId: 'af-1' }]) },
    platformIdentity: { findMany: vi.fn(async () => [{ platformUserId: 'sl-3', userId: 'af-3' }]) },
    userProfile: { findMany: vi.fn(async () => []) },
    ...over,
  })

  it('an imported title, runner-up and last place reach this season’s managers', async () => {
    const p = prisma()
    const h = await loadLeagueHistory(p as never, 'L1', 2026, links().currentTeams)
    expect(h.byOwner.get('af-1')![0]).toMatchObject({ year: 2025, champion: true })
    // No link for sl-2: its team name is unique in both seasons.
    expect(h.byOwner.get('af-2')![0]).toMatchObject({ year: 2025, runnerUp: true })
    expect(h.byOwner.get('af-3')![0]).toMatchObject({ year: 2025, champion: false })
    // sl-4 has no link and a name nobody carries now: kept under its own id, matched to no one.
    expect(h.byOwner.get('af-4')).toBeUndefined()
    expect(h.byOwner.get('sl-4')![0]).toMatchObject({ lastPlace: true })
    expect(p.platformIdentity.findMany.mock.calls[0][0]).toMatchObject({ where: { platformUserId: { in: ['sl-1', 'sl-2', 'sl-3', 'sl-4'] } } })
  })

  it('a link table that cannot be read is skipped, and without this season’s teams nothing is remapped', async () => {
    const broken = prisma({ leagueTeam: { findMany: vi.fn(async () => { throw new Error('down') }) } })
    const h = await loadLeagueHistory(broken as never, 'L1', 2026, links().currentTeams)
    expect(h.byOwner.get('af-1')).toBeUndefined()
    expect(h.byOwner.get('af-3')![0]).toMatchObject({ year: 2025 })
    const plain = await loadLeagueHistory(prisma() as never, 'L1', 2026)
    expect([...plain.byOwner.keys()].sort()).toEqual(['sl-1', 'sl-2', 'sl-3', 'sl-4'])
  })
})
