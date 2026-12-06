import assert from 'node:assert/strict'
import type { PrismaClient } from '@prisma/client'
import { normalizeSoccerGameStats } from '@/lib/scoring-runtime/soccerStatNormalization'
import box from '@/contracts/rolling-insights/fixtures/verified-soccer-box.20261031-9-21.json'

const sport = 'SOCCER'
const source = 'verified_soccer_box_backfill'
const day = new Date(box.day + 'T00:00:00Z')
const normalizeName = (name: string) =>
  name.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/[^a-z]/g, '')

/**
 * Historical repair for a Premier League result missing from Rolling Insights' player feed.
 * The mapped canonical key lets a later Rolling Insights box replace this source normally.
 * This importer only inserts missing lines and never reopens already-finalized leagues.
 */
export async function backfillVerifiedVillaFulhamBox(db: Pick<PrismaClient, '$transaction'>) {
  return db.$transaction(async (tx) => {
    const cacheKey = `SOCCER:rischedule:${box.season}:${box.day}`
    const schedule = await tx.sportsDataCache.findUnique({ where: { cacheKey }, select: { data: true } })
    const games = (schedule?.data as { games?: Array<{
      gameId: string; competition: string; status: string; startTime: string; replacedBy: string | null
    }> } | undefined)?.games
    const game = games?.find((row) => row.gameId === box.gameId && row.competition === box.competition)
    assert(game && ['final', 'completed'].includes(game.status) && !game.replacedBy &&
      game.startTime === box.kickoff, 'The recovered EPL fixture must be present and final')

    assert.equal(box.players.length, 32)
    for (const club of ['AVL', 'FUL']) {
      const players = box.players.filter((row) => row.team === club)
      assert.equal(players.length, 16)
      assert.equal(players.filter((row) => row.position === 'Goalkeeper').length, 1)
    }
    const providerIds = box.players.map((row) => row.rollingInsightsPlayerId)
    assert.equal(new Set(providerIds).size, box.players.length)
    const identities = await tx.playerIdentityMap.findMany({
      where: { sport, rollingInsightsId: { in: providerIds } },
      select: { id: true, rollingInsightsId: true, canonicalName: true, dob: true },
    })
    const byProvider = new Map(identities.map((id) => [id.rollingInsightsId, id]))
    assert.equal(byProvider.size, box.players.length, 'Some verified players have no AllFantasy identity')
    const data = box.players.map((row) => {
      const identity = byProvider.get(row.rollingInsightsPlayerId)!
      const canonical = row.rollingInsightsPlayerId === '354' && identity.canonicalName === 'Victor Lindeloef'
        ? 'Victor Lindelöf'
        : identity.canonicalName
      assert.equal(normalizeName(canonical), normalizeName(row.name), `Identity ${row.rollingInsightsPlayerId} does not match the verified player`)
      if (row.rollingInsightsPlayerId === '1371' && identity.dob) {
        assert.equal(new Date(identity.dob).toISOString().slice(0, 10), '2007-01-03')
      }
      assert(Object.values(row.stats).every((value) => Number.isInteger(value) && value >= 0), `Invalid verified stats for ${row.name}`)
      const group = row.position === 'Goalkeeper' ? 'goalkeepers' : 'fielders'
      const normalizedStatMap = {
        group, position: row.position, seasonType: 'regular', seasonTypeLabel: 'Regular Season',
        gameStartTimeUtc: box.kickoff, status: 'completed', stats: row.stats, scored: false,
      }
      assert(normalizeSoccerGameStats(normalizedStatMap).stats.minutes_played > 0)
      return {
        playerId: identity.id, gameId: `${box.gameId}:${group}`, providerPlayerId: row.rollingInsightsPlayerId,
        providerGameId: box.gameId, sportType: sport, season: box.season, weekOrRound: box.week,
        team: row.team, opponent: row.team === 'AVL' ? 'FUL' : 'AVL', gameDate: day, source,
        statPayload: { sources: box.sources, optaId: row.optaId, espnId: row.espnId, stats: row.stats },
        normalizedStatMap, fetchedAt: new Date(),
      }
    })

    const where = { sportType: sport, season: box.season, providerGameId: box.gameId, gameDate: day }
    const { count } = await tx.playerGameStat.createMany({ data, skipDuplicates: true })
    const stored = await tx.playerGameStat.findMany({
      where, select: { playerId: true, gameId: true, providerPlayerId: true, team: true, normalizedStatMap: true },
    })
    const expected = new Map(data.map((row) => [row.playerId, row]))
    assert.equal(stored.length, expected.size, 'The recovered fixture must have exactly one real line per player')
    for (const line of stored) {
      const row = expected.get(line.playerId)
      assert(row && line.gameId === row.gameId && line.providerPlayerId === row.providerPlayerId && line.team === row.team &&
        normalizeSoccerGameStats(line.normalizedStatMap).stats.minutes_played > 0, 'Stored fixture line must match its player and club')
    }
    return { gameId: box.gameId, written: count, verified: stored.length }
  })
}
