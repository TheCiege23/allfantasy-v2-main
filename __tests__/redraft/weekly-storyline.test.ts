/**
 * 2026-11-29, area 8: nothing ever wrote a weekly storyline for a native league (the generator had no caller and read
 * tables a native season does not use). Every active native league had only its creation-time constitution. The
 * storyline is now built from the week's final games and the standings, facts only.
 */
import { describe, expect, it, vi } from 'vitest'

import { buildWeeklyStoryline, writeNativeWeeklyStoryline, type StoryGame, type StoryStanding } from '@/lib/redraft/weeklyStoryline'

const standings: StoryStanding[] = [
  { team: 'Bench Mob', wins: 5, losses: 1, ties: 0, pointsFor: 900, streak: 'W4' },
  { team: 'Rally Caps', wins: 2, losses: 4, ties: 0, pointsFor: 700, streak: 'W1' },
  { team: 'Cold Feet', wins: 1, losses: 5, ties: 0, pointsFor: 600, streak: 'L5' },
  { team: 'Steady Eddies', wins: 4, losses: 2, ties: 0, pointsFor: 820, streak: 'L1' },
]

describe('the weekly storyline', () => {
  it('an upset by record is the headline when no win chance was stored', () => {
    const games: StoryGame[] = [
      // Rally Caps went in 1-4 against a 4-1 Steady Eddies (wins before the week: 1 vs 4).
      { home: 'Rally Caps', away: 'Steady Eddies', homeScore: 120.4, awayScore: 101.2, homeWinsBefore: 1, awayWinsBefore: 4 },
      { home: 'Bench Mob', away: 'Cold Feet', homeScore: 160.0, awayScore: 99.5, homeWinsBefore: 4, awayWinsBefore: 1 },
    ]
    const s = buildWeeklyStoryline({ leagueName: 'Sunday Night Redraft', week: 6, games, standings })!
    expect(s.title).toBe('Week 6: Rally Caps stuns Steady Eddies')
    expect(s.summary).toContain('Rally Caps went in 3 wins behind and beat Steady Eddies 120.4–101.2.')
    expect(s.summary).toContain("Bench Mob put up the week's top score, 160.0.")
    expect(s.body.split('\n')).toEqual([
      'Top score: Bench Mob, 160.0',
      'Biggest win: Bench Mob over Cold Feet by 60.5',
      'Closest game: Rally Caps edged Steady Eddies by 19.2',
      'Upset: Rally Caps went in 3 wins behind and beat Steady Eddies',
      'Standings leader: Bench Mob, 5-1',
      'Hottest: Bench Mob, 4 straight wins',
      'Coldest: Cold Feet, 5 straight losses',
    ])
  })

  it('a rout is relative to the sport’s scores: the same 30-point margin is a rout in soccer, not in the NBA', () => {
    const soccer = buildWeeklyStoryline({ leagueName: 'L', week: 4, standings: [], games: [{ home: 'A', away: 'B', homeScore: 70, awayScore: 40 }] })!
    expect(soccer.title).toBe('Week 4: A routs B')
    const nba = buildWeeklyStoryline({ leagueName: 'L', week: 4, standings: [], games: [{ home: 'A', away: 'B', homeScore: 430, awayScore: 400 }] })!
    expect(nba.title).toBe('Week 4: A owns the week')
  })

  it('without an upset a rout leads; otherwise the top score', () => {
    const rout = buildWeeklyStoryline({ leagueName: 'L', week: 2, standings: [], games: [{ home: 'A', away: 'B', homeScore: 140, awayScore: 90 }] })!
    expect(rout.title).toBe('Week 2: A routs B')
    const close = buildWeeklyStoryline({ leagueName: 'L', week: 2, standings: [], games: [{ home: 'A', away: 'B', homeScore: 100, awayScore: 95 }] })!
    expect(close.title).toBe('Week 2: A owns the week')
  })

  it('a stored win chance under 40% is an upset; a tie is reported as a tie; no games, no story', () => {
    const s = buildWeeklyStoryline({ leagueName: 'L', week: 3, standings: [], games: [
      { home: 'A', away: 'B', homeScore: 7, awayScore: 5, homeWinPct: 0.3, awayWinPct: 0.7 },
      { home: 'C', away: 'D', homeScore: 4, awayScore: 4 },
    ] })!
    expect(s.title).toBe('Week 3: A stuns B')
    expect(s.body).toContain('Tie: C and D, 4.0 each')
    expect(buildWeeklyStoryline({ leagueName: 'L', week: 1, games: [], standings })).toBeNull()
  })

  it('a playoff week says so and does not lead with the regular-season standings', () => {
    const s = buildWeeklyStoryline({ leagueName: 'L', week: 15, standings, games: [{ home: 'A', away: 'B', homeScore: 110, awayScore: 100, playoff: true }] })!
    expect(s.title).toMatch(/^Week 15 \(playoffs\):/)
    expect(s.summary).not.toContain('leads')
  })
})

describe('writing it for a native season', () => {
  const mk = (platform: string, existing: { id: string } | null = null) => {
    const create = vi.fn(async () => ({}))
    const update = vi.fn(async () => ({}))
    const findMany = vi.fn(async () => [
      { homeRosterId: 'r1', awayRosterId: 'r2', type: 'regular', homeScore: 150, awayScore: 100, homeWinPct: null, awayWinPct: null,
        homeRoster: { teamName: 'Bench Mob', ownerName: 'a' }, awayRoster: { teamName: 'Cold Feet', ownerName: 'b' } },
    ])
    const prisma = {
      redraftSeason: { findUnique: vi.fn(async () => ({ leagueId: 'L1', season: 2026, league: { name: 'Lg', platform } })) },
      redraftMatchup: { findMany },
      redraftRoster: { findMany: vi.fn(async () => [
        { id: 'r1', teamName: 'Bench Mob', ownerName: 'a', wins: 5, losses: 1, ties: 0, pointsFor: 900, streak: 'W4' },
        { id: 'r2', teamName: 'Cold Feet', ownerName: 'b', wins: 1, losses: 5, ties: 0, pointsFor: 600, streak: 'L5' },
      ]) },
      leagueStoryline: { findFirst: vi.fn(async () => existing), create, update },
    }
    return { prisma, create, update, findMany }
  }

  it('writes a weekly_storyline row for the week, leaving pre-draft weeks out of its games', async () => {
    const m = mk('manual')
    expect(await writeNativeWeeklyStoryline(m.prisma as never, 's1', 6)).toBe(true)
    expect(m.findMany.mock.calls[0][0]).toMatchObject({ where: { week: 6, status: 'final', NOT: { type: 'pre_league' } } })
    expect(m.create).toHaveBeenCalledWith({ data: expect.objectContaining({ leagueId: 'L1', season: 2026, week: 6, storyType: 'weekly_storyline', title: 'Week 6: Bench Mob routs Cold Feet' }) })
  })

  it('a re-run rewrites the same row; an imported league gets none', async () => {
    const again = mk('manual', { id: 'st1' })
    await writeNativeWeeklyStoryline(again.prisma as never, 's1', 6)
    expect(again.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'st1' } }))
    expect(again.create).not.toHaveBeenCalled()
    const imported = mk('sleeper')
    expect(await writeNativeWeeklyStoryline(imported.prisma as never, 's1', 6)).toBe(false)
    expect(imported.create).not.toHaveBeenCalled()
  })
})

describe('a season-total league (best ball "most points wins") is told by points', () => {
  // Rally Caps have the most points; Bench Mob the best record. Only points count here.
  const pts: StoryStanding[] = [
    { team: 'Bench Mob', wins: 5, losses: 1, ties: 0, pointsFor: 900, streak: 'W4' },
    { team: 'Rally Caps', wins: 2, losses: 4, ties: 0, pointsFor: 1010, streak: 'L3' },
  ]
  const games: StoryGame[] = [{ home: 'Rally Caps', away: 'Bench Mob', homeScore: 160, awayScore: 90, homeWinsBefore: 2, awayWinsBefore: 5 }]

  it('names the points leader, with points, and no head-to-head story', () => {
    const s = buildWeeklyStoryline({ leagueName: 'BB', week: 7, games, standings: pts, rankBy: 'points' })!
    expect(s.summary).toContain('Rally Caps leads BB at 1010.0 points.')
    expect(s.body).toContain('Points leader: Rally Caps, 1010.0 points')
    expect(s.title).toBe('Week 7: Rally Caps owns the week')
    expect(s.body).not.toMatch(/Upset|Biggest win|Closest game|Hottest|Coldest|Standings leader/)
    expect(s.metadata.rankBy).toBe('points')
  })

  it('[control] the same week in a head-to-head league is still told by record', () => {
    const s = buildWeeklyStoryline({ leagueName: 'BB', week: 7, games, standings: pts })!
    expect(s.summary).toContain('Bench Mob leads BB at 5-1.')
    expect(s.title).toBe('Week 7: Rally Caps stuns Bench Mob')
  })

  it('the writer reads points-only seeding off the league and ranks by points', async () => {
    const create = vi.fn(async () => ({}))
    const prisma = {
      redraftSeason: { findUnique: vi.fn(async () => ({ leagueId: 'L1', season: 2026,
        league: { name: 'BB', platform: 'manual', settings: { playoff_structure: { seeding_rules: 'points_only' } }, playoffSeedingRule: 'default' } })) },
      redraftMatchup: { findMany: vi.fn(async () => [
        { homeRosterId: 'r2', awayRosterId: 'r1', type: 'regular', homeScore: 160, awayScore: 90, homeWinPct: null, awayWinPct: null,
          homeRoster: { teamName: 'Rally Caps', ownerName: 'b' }, awayRoster: { teamName: 'Bench Mob', ownerName: 'a' } },
      ]) },
      redraftRoster: { findMany: vi.fn(async () => [
        { id: 'r1', teamName: 'Bench Mob', ownerName: 'a', wins: 5, losses: 1, ties: 0, pointsFor: 900, streak: 'W4' },
        { id: 'r2', teamName: 'Rally Caps', ownerName: 'b', wins: 2, losses: 4, ties: 0, pointsFor: 1010, streak: 'L3' },
      ]) },
      leagueStoryline: { findFirst: vi.fn(async () => null), create, update: vi.fn() },
    }
    expect(await writeNativeWeeklyStoryline(prisma as never, 's1', 7)).toBe(true)
    expect(create).toHaveBeenCalledWith({ data: expect.objectContaining({ summary: expect.stringContaining('Rally Caps leads BB at 1010.0 points.') }) })
  })
})
