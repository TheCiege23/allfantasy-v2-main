// @vitest-environment node
/**
 * The reads of NFL game lines the home page's win probability waits for. Two are season-wide: kicker and defense rates
 * (`lib/af-projections/nflSpecialistRates.ts`) and defense against position (`lib/redraft/nflRosterOutlook.ts`), which
 * used to read all of `player_game_stats`, 1 GB in production, for one sport's one season (2026-12-26). The third is
 * the learned factors' recent lines (`lib/af-projections/nflFactorGameLines.ts`), which brought back every stat to use one.
 *
 * Against a real PostgreSQL, because the change is SQL. Two questions: are the answers the same as asking for the
 * season in one go, and does Postgres now go through the index?
 *
 * Runs only when RUN_SEASON_RECORDS_DB=1 and DATABASE_URL names the disposable local `seasonrecords` database
 * (.github/workflows/season-roster-records-db.yml). It removes the game lines it finds there.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const enabled = process.env.RUN_SEASON_RECORDS_DB === '1'
if (enabled) {
  const target = new URL(process.env.DATABASE_URL ?? 'http://invalid')
  if (!['127.0.0.1', 'localhost'].includes(target.hostname) || target.pathname !== '/seasonrecords') {
    throw new Error('The NFL game lines test needs the disposable local seasonrecords database')
  }
}

vi.mock('server-only', () => ({}))

import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { usageOf } from '@/lib/af-projections/factors/factorObservations'
import { liveFactorAdjustments, type FactorGameLineRow } from '@/lib/af-projections/factors/factorTables'
import { readNflFactorLines } from '@/lib/af-projections/nflFactorGameLines'
import { specialistGamesSql } from '@/lib/af-projections/nflSpecialistRates'
import { pointsAllowedSql } from '@/lib/redraft/nflRosterOutlook'

const SEASON = 2026

/** What each read was before: the whole season in one go. */
const specialistGamesInOneGo = (season: number) => Prisma.sql`
  SELECT "playerId", normalized_stat_map AS "normalizedStatMap"
  FROM player_game_stats
  WHERE "sportType" = 'NFL' AND season = ${season}
    AND (jsonb_exists(normalized_stat_map::jsonb, 'pts_allow')
      OR jsonb_exists(normalized_stat_map::jsonb, 'fga')
      OR jsonb_exists(normalized_stat_map::jsonb, 'xpa'))`
const pointsAllowedInOneGo = (season: number, week: number) => Prisma.sql`
  select upper(g.opponent) as defense, upper(p.position) as position, g."weekOrRound" as week, sum(g."fantasyPoints")::float8 as points
  from player_game_stats g
  join sports_players p on p.id = 'NFL:' || g."playerId" and p.sport = 'NFL'
  where g."sportType" = 'NFL' and g.season = ${season} and g."weekOrRound" < ${week}
    and g.opponent is not null and upper(p.position) in ('QB', 'RB', 'WR', 'TE', 'K')
  group by 1, 2, 3`

/** The rows in no particular order, so two reads are compared as sets. */
const rowsOf = async (sql: Prisma.Sql) => (await prisma.$queryRaw<unknown[]>(sql)).map((r) => JSON.stringify(r)).sort()
const planOf = async (sql: Prisma.Sql) =>
  (await prisma.$queryRaw<Array<Record<string, string>>>(Prisma.sql`EXPLAIN ${sql}`)).map((r) => Object.values(r)[0]).join('\n')

describe.skipIf(!enabled)('the season’s NFL game lines, a week at a time', () => {
  beforeAll(async () => {
    await prisma.$executeRaw`DELETE FROM player_game_stats`
    await prisma.$executeRaw`DELETE FROM sports_players WHERE id LIKE 'NFL:%'`
    // 300 players; one position the ranks do not cover, and lower-case spellings the read folds.
    await prisma.$executeRaw`
      INSERT INTO sports_players (id, sport, name, team, position, stats, projections, last_updated, data_source)
      SELECT 'NFL:' || i, 'NFL', 'Player ' || i, 'KC', (ARRAY['QB','rb','WR','TE','K','LB'])[1 + i % 6], '{}', '{}', now(), 'test'
      FROM generate_series(1, 300) i`
    // Five seasons and three sports of lines. NFL 2026 has no week 6 or 7, a week 0 and a playoff week 19.
    await prisma.$executeRaw`
      INSERT INTO player_game_stats (id, "playerId", "gameId", season, "weekOrRound", stat_payload, normalized_stat_map, "fantasyPoints", "sportType", opponent, "updatedAt")
      SELECT sport || season || '-' || week || '-' || i, i::text, season || '-' || week, season, week, '{}',
        CASE i % 10
          WHEN 0 THEN jsonb_build_object('fga', i % 4, 'fgm_30_39', i % 3)
          WHEN 1 THEN jsonb_build_object('pts_allow', i % 40, 'dst_sack', i % 5)
          WHEN 2 THEN jsonb_build_object('xpa', 2, 'pat_made', i % 3)
          WHEN 3 THEN '"text"'::jsonb
          ELSE jsonb_build_object('rec', i % 9, 'off_snp', i % 70) END,
        ((i * 37 + week * 11) % 400) / 4.0, sport,
        CASE WHEN i % 13 = 0 THEN NULL ELSE (ARRAY['KC','buf','NYJ','DAL','SF','LV'])[1 + (i + week) % 6] END, now()
      FROM unnest(ARRAY['NFL','MLB','NCAAF']) sport, generate_series(2022, 2026) season,
        unnest(ARRAY[0,1,2,3,4,5,8,9,10,11,12,13,14,15,16,19]) week, generate_series(1, 300) i`
    // Half this season's lines carry their date, the other half only a week.
    await prisma.$executeRaw`
      UPDATE player_game_stats SET game_date = make_date(2026, 9, 13) + ("weekOrRound" - 1) * 7, team = (ARRAY['KC','BUF'])[1 + ("weekOrRound" / 9) % 2]
      WHERE season = 2026 AND "sportType" = 'NFL' AND "playerId"::int % 2 = 0`
    // Shapes a feed has sent or could: snaps as text, under `stats`, zero or missing; a line marked not scored; an old one.
    await prisma.$executeRaw`
      INSERT INTO player_game_stats (id, "playerId", "gameId", provider_game_id, season, "weekOrRound", stat_payload, normalized_stat_map, "fantasyPoints", "sportType", team, game_date, "updatedAt")
      SELECT 'odd-' || n, 'odd', game, provider, season, week, '{}', map::jsonb, points, sport, team, day::date, now()
      FROM (VALUES
        (1, 'g1:odd', NULL,  2026, 1, '{"off_snp":41}',                         12.35, 'NFL', 'KC', '2026-09-13'),
        (2, 'g2:odd', 'p2',  2026, 2, '{"off_snp":" 45 "}',                     0.1,   'NFL', 'KC', '2026-09-20'),
        (3, 'g3:odd', '',    2026, 3, '{"stats":{"off_snp":50}}',               7,     'NFL', NULL, '2026-09-27'),
        (4, 'g4:odd', 'p4',  2026, 4, '{"off_snp":0,"stats":{"off_snp":22}}',   -2.4,  'NFL', 'KC', '2026-10-04'),
        (5, 'g5:odd', 'p5',  2026, 5, '{"off_snp":60,"scored":false}',          30,    'NFL', 'KC', '2026-10-11'),
        (6, 'g6:odd', 'p6',  2026, 6, '{"off_snp":60,"scored":"false"}',        30,    'NFL', 'KC', '2026-10-18'),
        (7, 'g7:odd', 'p7',  2026, 7, '{"off_snp":33,"scored":true}',           9.9,   'nfl', 'KC', '2026-10-25'),
        (8, 'g8:odd', 'p8',  2026, 8, 'null',                                   4,     'NFL', 'KC', '2026-11-01'),
        (9, 'g9:odd', 'p9',  2026, 9, '[1,2]',                                  5,     'NFL', 'KC', NULL),
        (10, 'g10',   'p10', 2025, 9, '{"off_snp":"none"}',                     6,     'NFL', 'KC', NULL),
        (11, 'g11',   'p11', 2024, 9, '{"off_snp":10}',                         6,     'NFL', 'KC', NULL),
        (12, 'g12',   'p12', 2026, 1, '{"off_snp":10}',                         6,     'NFL', 'KC', '2026-08-28'),
        (13, 'g13',   'p13', 2026, 1, '{"off_snp":10}',                         6,     'NFL', 'KC', '2026-08-27'),
        (14, 'g14',   'p14', 2026, 1, '{"off_snp":10}',                         6,     'NBA', 'KC', '2026-12-01')
      ) v(n, game, provider, season, week, map, points, sport, team, day)`
    await prisma.$executeRaw`ANALYZE player_game_stats`
    await prisma.$executeRaw`ANALYZE sports_players`
  }, 120_000)
  afterAll(async () => {
    await prisma.$executeRaw`DELETE FROM player_game_stats`
    await prisma.$executeRaw`DELETE FROM sports_players WHERE id LIKE 'NFL:%'`
    await prisma.$disconnect()
  })

  it('finds the same kicker and defense games: every week of the season, and no other season or sport', async () => {
    const rows = await rowsOf(specialistGamesSql(SEASON))
    expect(rows).toEqual(await rowsOf(specialistGamesInOneGo(SEASON)))
    // 90 of the 300 players carry one of the stats, in each of the 16 weeks.
    expect(rows).toHaveLength(90 * 16)
  })

  it('adds up the same points allowed, whichever week is asked about', async () => {
    for (const week of [0, 1, 2, 7, 9, 16, 19, 20, 25]) {
      const rows = await rowsOf(pointsAllowedSql(SEASON, week))
      expect(rows, `before week ${week}`).toEqual(await rowsOf(pointsAllowedInOneGo(SEASON, week)))
      expect(rows.length > 0, `before week ${week}`).toBe(week > 0)
    }
  })

  it('says nothing for a season with no games', async () => {
    expect(await rowsOf(specialistGamesSql(2031))).toEqual([])
    expect(await rowsOf(pointsAllowedSql(2031, 12))).toEqual([])
  })

  /** What each read was before: every column the factors look at, with all of each game's stats. */
  const NOW = new Date('2026-12-26T06:00:00.000Z')
  const wholeLines = (ids: readonly string[]): Promise<FactorGameLineRow[]> => prisma.playerGameStat.findMany({
    where: { playerId: { in: [...ids] }, sportType: { in: ['NFL', 'nfl'] }, OR: [{ gameDate: { gte: new Date(NOW.getTime() - 120 * 86_400_000) } }, { gameDate: null, season: { gte: 2025 } }] },
    select: { playerId: true, gameId: true, providerGameId: true, gameDate: true, season: true, weekOrRound: true, team: true, fantasyPoints: true, normalizedStatMap: true },
  })
  const IDS = ['odd', 'nobody', ...Array.from({ length: 200 }, (_, i) => String(i + 1))]

  it('🛑 the learned factors see the same games, dates, teams, points and snaps', async () => {
    const seen = (rows: FactorGameLineRow[]) => rows
      .filter((r) => String((r.normalizedStatMap as { scored?: unknown } | null)?.scored) !== 'false')
      .map((r) => JSON.stringify([r.playerId, r.providerGameId || r.gameId.split(':')[0], r.gameDate, r.season, r.weekOrRound, r.team, r.fantasyPoints, usageOf('NFL', r.normalizedStatMap)]))
      .sort()
    const cut = seen(await readNflFactorLines(IDS, NOW))
    expect(cut).toEqual(seen(await wholeLines(IDS)))
    // The odd player: 14 lines, less two not scored, one too old by season, one by a day, and one of another sport.
    expect(cut.filter((l) => l.startsWith('["odd"'))).toHaveLength(9)
    expect(cut.length).toBeGreaterThan(200 * 16)
  })

  it('and move each player by exactly the same amount', async () => {
    const level = (factor: string, name: string, multiplier: number) => ({ factor, level: name, multiplier, games: 900, published: true })
    const table = { sport: 'NFL', generatedAt: NOW.toISOString(), observations: 9000, opponentRatios: {}, holdout: null,
      levels: [level('form', 'hot', 1.04), level('form', 'cold', 0.95), level('usage', 'rising', 1.05), level('usage', 'falling', 0.93), level('team_change', 'new_team', 0.9)] } as never
    const players = IDS.map((id) => ({ key: id, gameLogId: id, next: { atMs: NOW.getTime() } }))
    const before = await liveFactorAdjustments(prisma, { sport: 'NFL', table, players, now: NOW })
    const after = await liveFactorAdjustments(prisma, { sport: 'NFL', table, players, now: NOW, readLines: readNflFactorLines })
    expect(before.size).toBeGreaterThan(50)
    expect(after).toEqual(before)
  })

  it('🛑 goes through the index: no read of the whole table is left in the plan', async () => {
    for (const sql of [specialistGamesSql(SEASON), pointsAllowedSql(SEASON, 16)]) {
      const plan = await planOf(sql)
      expect(plan).toContain('player_game_stats_sportType_season_weekOrRound_idx')
      expect(plan).not.toMatch(/Seq Scan on player_game_stats/)
    }
  })
})
