// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import type { PrismaClient } from '@prisma/client'
import { computeSeasonRecap } from '@/lib/season-recap/computeSeasonRecap'
import { loadArchivedSeasonRecap } from '@/lib/season-recap/loadArchivedSeasonRecap'
import { loadSeasonRecapInput } from '@/lib/season-recap/loadSeasonRecapInput'
import { seasonPlayerHonors } from '@/lib/season-recap/seasonPlayerHonors'
import { seasonRecapChatHref, seasonRecapChatText } from '@/lib/season-recap/seasonRecapPresentation'
import { seasonRecapCardView } from '@/lib/share/seasonRecapCard'
import { recapInput } from './recapFixture'

describe('season awards and imported history', () => {
  it('uses only reconciled scores and gives distinct awards to the total leader and weekly leader', () => {
    const weeks = [1, 2, 3]
    const finals = weeks.flatMap((week) => [
      { rosterId: '1', week, points: 100 },
      { rosterId: '2', week, points: week === 3 ? 10 : 120 },
    ])
    const starters = finals.map((row) => ({ ...row, playerId: row.rosterId, rosterId: Number(row.rosterId) }))
    const names = new Map([['1', 'Alex Total'], ['2', 'River Weekly']])
    const seats = new Map([[1, '1'], [2, '2']])
    const honors = seasonPlayerHonors(finals, starters, names, seats)
    expect(honors).toEqual({
      highestScoringPlayer: { playerName: 'Alex Total', points: 300 },
      playerOfTheYear: { playerName: 'River Weekly', weeksLed: 2 },
    })
    expect(seasonPlayerHonors(finals, starters.slice(1), names, seats)).toBeNull()
    const input = recapInput({ playerHonors: honors, priorLastPlaceOwnerId: 'own-bears-22' })
    const recap = computeSeasonRecap({ ...input, teams: input.teams.map((team) => ({ ...team, managerName: team.name + ' manager' })) })
    expect(recap.managerOfTheYear?.managerName).toBe('Aces manager')
    expect(recap.worstToFirst?.name).toBe('Bears')
    expect(seasonRecapChatText(recap)).toContain('River Weekly')
    expect(seasonRecapCardView(recap, 'highestScoringPlayer')).toMatchObject({ title: 'Alex Total', value: '300.0 pts' })
    expect(seasonRecapCardView(recap, 'playerOfTheYear')).toMatchObject({ title: 'River Weekly', value: '2' })
    const roto = computeSeasonRecap({ ...input, usesCategories: true, playerHonors: null })
    expect(roto).toMatchObject({ champion: { name: 'Bears' }, mostPointsFor: null, playerOfTheYear: null, highestWeek: null })
  })

  it('reads the correct provider archive, honors its actual champion, and suppresses active seasons', async () => {
    const teamRecords = [
      { rosterId: 3, ownerId: 'provider-3', managerName: 'Dana', teamName: 'Falcons', wins: 6, losses: 1, pointsFor: 1000 },
      { rosterId: 4, ownerId: 'provider-4', managerName: 'Jules', teamName: 'Lions', wins: 4, losses: 3, pointsFor: 800, isChampion: true },
    ]
    const current = { status: 'complete', platformLeagueId: 'external-league', teamRecords,
      league: { sport: 'NFL', platform: 'sleeper', platformLeagueId: 'external-league', season: 2026, status: 'complete' } }
    const prior = { status: 'complete', teamCount: 2, teamRecords }
    const findArchive = vi.fn().mockResolvedValueOnce(current).mockResolvedValueOnce(prior)
    const findMatchups = vi.fn(async () => [])
    const db = { leagueSeason: { findUnique: findArchive }, matchupFact: { findMany: findMatchups } } as unknown as PrismaClient
    const now = new Date('2027-02-01T12:00:00Z')
    const input = await loadArchivedSeasonRecap(db, 'league-42', 2026, now)
    expect(input).toBeTruthy()
    expect(computeSeasonRecap(input!)).toMatchObject({
      leagueId: 'league-42', champion: { name: 'Lions' },
      managerOfTheYear: { managerName: 'Dana' }, mostPointsFor: { name: 'Falcons' }, playerOfTheYear: null,
      worstToFirst: { name: 'Lions', basis: 'regular' },
    })
    expect(findMatchups).toHaveBeenCalledWith(expect.objectContaining({ where: { leagueId: 'league-42', season: 2026 } }))
    findArchive.mockResolvedValueOnce({ ...current, status: 'active', league: { ...current.league, status: 'in_season' } })
    expect(await loadArchivedSeasonRecap(db, 'league-42', 2026, now)).toBeNull()
  })

  it.each(['sleeper', 'fantrax'])('uses the completed %s archive while its workspace redraft record is in season', async (platform) => {
    const leagueId = 'imported-league'
    const platformLeagueId = 'provider-season'
    const archive = {
      status: 'complete',
      platformLeagueId,
      teamRecords: [
        { rosterId: '1', teamName: 'Falcons', pointsFor: 1000 },
        { rosterId: '2', teamName: 'Lions', pointsFor: 800, isChampion: true },
      ],
      league: { sport: 'NFL', platform, platformLeagueId, season: 2026, status: 'complete' },
    }
    const workspaceSeason = vi.fn().mockResolvedValue({ status: 'in_season' })
    const db = {
      league: { findUnique: vi.fn().mockResolvedValue({ platform }) },
      redraftSeason: { findUnique: workspaceSeason },
      leagueSeason: { findUnique: vi.fn().mockResolvedValueOnce(archive).mockResolvedValueOnce(null) },
      matchupFact: { findMany: vi.fn().mockResolvedValue([]) },
    } as unknown as PrismaClient

    const input = await loadSeasonRecapInput(leagueId, 2026, { db })
    expect(workspaceSeason).not.toHaveBeenCalled()
    expect(input).not.toBeNull()
    expect(computeSeasonRecap(input!)).toMatchObject({
      leagueId, season: 2026, champion: { name: 'Lions' }, mostPointsFor: { name: 'Falcons' },
    })
  })

  it('does not generate a native season recap from an unfinished redraft season', async () => {
    const archive = vi.fn()
    const db = {
      league: { findUnique: vi.fn().mockResolvedValue({ platform: 'manual' }) },
      redraftSeason: { findUnique: vi.fn().mockResolvedValue({ status: 'in_season' }) },
      leagueSeason: { findUnique: archive },
    } as unknown as PrismaClient

    expect(await loadSeasonRecapInput('native-league', 2026, { db })).toBeNull()
    expect(archive).not.toHaveBeenCalled()
  })

  it('only opens a link for a verified Chimmy recap with a league and season', () => {
    const metadata = { chimmyMoment: { kind: 'season_recap' }, seasonRecap: { leagueId: 'league-42', season: 2026 } }
    expect(seasonRecapChatHref(metadata)).toBeNull()
    expect(seasonRecapChatHref({ ...metadata, chimmy: true })).toBe('/league/league-42?view=history&recap=2026')
    expect(seasonRecapChatHref({ ...metadata, chimmy: true, seasonRecap: { leagueId: '//other.test', season: 2026 } })).toBeNull()
  })
})
