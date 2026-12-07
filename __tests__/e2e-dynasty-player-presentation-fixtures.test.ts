import { describe, expect, it } from 'vitest'
import { FIXTURE_SPORTS, fixtureApiResponses, fixturePoolEntries } from '@/app/e2e/draft-room-fixture/fixtures'
import { matchupResponse, rosterResponse, tradeRostersResponse, tradesResponse, waiverPlayersResponse } from '@/app/e2e/redraft-league/screens/fixtures'
import { SAMPLE_PLAYER_PORTRAIT } from '@/app/e2e/playerPresentationFixtures'
import { formatStoredPlayerSeasonStats } from '@/lib/player-data/adapters/waiverPlayerAdapter'

const current = Date.UTC(2026, 11, 6)
const photo = new URL(SAMPLE_PLAYER_PORTRAIT, 'http://localhost:3314').href

describe('dynasty player presentation fixtures', () => {
  it.each(FIXTURE_SPORTS)('%s draft, roster, matchup, waiver and trade samples carry photos, crests and season or scoring figures', (sport) => {
    const draft = fixturePoolEntries(sport, { dynastyPhase: 'startup', headshotUrl: photo })
    expect(draft[0]?.display).toMatchObject({
      sport,
      assets: { headshotUrl: photo, teamLogoUrl: expect.stringMatching(/^https:\/\//) },
      stats: { fantasyPointsPerGame: expect.any(Number), projectedPointsPerGame: expect.any(Number) },
    })
    expect(fixtureApiResponses(current, { sport, dynastyPhase: 'rookie', headshotUrl: photo }).snapshot).toMatchObject({
      draftModeLabel: 'rookie',
      picks: expect.arrayContaining([expect.objectContaining({ playerImageUrl: photo })]),
    })

    const roster = rosterResponse(sport, 'season', true)
    expect(roster.unifiedRoster[0]).toMatchObject({
      headshotUrl: SAMPLE_PLAYER_PORTRAIT,
      teamLogoUrl: expect.stringMatching(/^https:\/\//),
      projectedPoints: expect.any(Number),
    })
    expect(formatStoredPlayerSeasonStats(sport, roster.unifiedRoster[0]?.normalizedStats?.cacheStats)).not.toEqual([])
    const matchup = matchupResponse(sport, true).payload
    expect(matchup.left.starters[0]).toMatchObject({
      headshotUrl: SAMPLE_PLAYER_PORTRAIT,
      teamLogoUrl: expect.stringMatching(/^https:\/\//),
      currentPoints: expect.any(Number),
    })
    expect(matchup.left.bench.players[0]).toMatchObject({
      headshotUrl: SAMPLE_PLAYER_PORTRAIT,
      teamLogoUrl: expect.stringMatching(/^https:\/\//),
    })
    expect(matchup.left.bench.total).toEqual(expect.any(Number))

    const waiver = waiverPlayersResponse(sport, true).players[0]
    expect(waiver).toMatchObject({
      headshotUrl: SAMPLE_PLAYER_PORTRAIT,
      teamLogoUrl: expect.stringMatching(/^https:\/\//),
    })
    expect(formatStoredPlayerSeasonStats(sport, waiver?.normalizedStats?.cacheStats)).not.toEqual([])
    const trade = tradeRostersResponse(sport, true).rosters[0]?.players[0]
    expect(trade).toMatchObject({
      imageUrl: SAMPLE_PLAYER_PORTRAIT,
      teamLogoUrl: expect.stringMatching(/^https:\/\//),
      seasonStatsSummary: expect.arrayContaining([expect.any(String)]),
    })
    expect(tradesResponse(sport, true).tradeBlock[0]).toMatchObject({
      headshotUrl: SAMPLE_PLAYER_PORTRAIT,
      teamLogoUrl: expect.stringMatching(/^https:\/\//),
      seasonStatsSummary: expect.arrayContaining([expect.any(String)]),
    })
  })

  it('keeps the existing redraft draft fixture payload by default', () => {
    expect(fixturePoolEntries('NFL')).toHaveLength(17)
    expect(fixturePoolEntries('NFL')[0]?.display).toBeUndefined()
  })
})
