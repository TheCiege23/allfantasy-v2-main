// @vitest-environment node
/**
 * Projections are saved 100 players per statement (`lib/af-projections/saveProjectionRows.ts`) instead of one
 * `upsert` each. Against a real PostgreSQL, because the change is SQL: are the stored rows the ones the `upsert`
 * stored, and does a bad row still cost only itself?
 *
 * Runs only when RUN_SEASON_RECORDS_DB=1 and DATABASE_URL names the disposable local `seasonrecords` database
 * (.github/workflows/season-roster-records-db.yml). It removes the projection rows it finds there.
 */
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

const enabled = process.env.RUN_SEASON_RECORDS_DB === '1'
if (enabled) {
  const target = new URL(process.env.DATABASE_URL ?? 'http://invalid')
  if (!['127.0.0.1', 'localhost'].includes(target.hostname) || target.pathname !== '/seasonrecords') {
    throw new Error('The saved projections test needs the disposable local seasonrecords database')
  }
}

import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import {
  saveProjectedPlayers,
  type MirrorRow,
  type ProjectedPlayer,
  type SnapshotRow,
} from '@/lib/af-projections/saveProjectionRows'

const NOW = new Date('2026-12-31T07:50:02.123Z')

/** Rates that do not end, a tiny and a huge one, nulls, nesting, and names that break careless quoting. */
function player(n: number, over: Partial<SnapshotRow> = {}): ProjectedPlayer {
  const season: SnapshotRow = {
    playerId: `p${n}`,
    playerName: n % 3 === 0 ? `D'Ángelo "Dee" \\ O’Neil ${n}` : `Player ${n}`,
    sport: 'NFL',
    position: 'WR',
    week: null,
    season: 2026,
    baselineProjection: (22 * (n + 1)) / 13,
    weatherAdjustment: 0,
    afProjection: n % 5 === 0 ? -(n + 1) / 17 : (n + 1) / 7,
    rosProjection: n % 4 === 0 ? null : n * 1.25,
    rosWeeksRemaining: n % 4 === 0 ? null : 3,
    adjustmentFactors: {
      engine: 'af-projections/v1',
      perGameRates: { goals: (n + 1) / 17, fouls: 12 / 7, tiny: 1e-7 / 3, huge: 1e15 / 7, whole: n, none: null },
      confidenceReasons: ['2 games in the season sample', `line one\nline "two" ${n}`],
      idp: null,
    },
    adjustmentReason: n % 2 === 0 ? null : 'matchup; é ✓',
    confidenceLevel: 'high',
    computedAt: NOW,
    snapshotLookupKey: `p${n}|2026|w|none`,
    ...over,
  }
  const weekly: SnapshotRow = { ...season, week: 17, afProjection: season.afProjection / 3, snapshotLookupKey: `p${n}|2026|17|none` }
  const mirror: MirrorRow = {
    playerId: `s${n}`,
    sport: 'NFL',
    season: '2026',
    week: 17,
    scoringPresetId: 'ppr',
    source: 'allfantasy',
    projectedPoints: weekly.afProjection,
    stats: { name: season.playerName, projectedPoints: weekly.afProjection },
    fetchedAt: NOW,
    expiresAt: new Date(NOW.getTime() + 7 * 86_400_000),
  }
  return { season, weekly, mirror }
}

const upsertSnapshot = (row: SnapshotRow) =>
  prisma.aFProjectionSnapshot.upsert({ where: { snapshotLookupKey: row.snapshotLookupKey }, create: row, update: row })
const upsertMirror = ({ projectedPoints, stats, fetchedAt, expiresAt, ...key }: MirrorRow) =>
  prisma.fantasyProjection.upsert({
    where: { uniq_fantasy_projection_player_week_scoring_source: key },
    update: { projectedPoints, stats, fetchedAt, expiresAt },
    create: { ...key, projectedPoints, stats, fetchedAt, expiresAt },
  })

/** Every column as stored text, except the random id and the two times that are "when this was saved". */
const stored = async () => ({
  snapshots: (
    await prisma.$queryRaw<Array<{ r: string }>>(
      Prisma.sql`SELECT (to_jsonb(t) - 'id')::text AS r FROM "AFProjectionSnapshot" t ORDER BY "snapshotLookupKey"`,
    )
  ).map((row) => row.r),
  mirrors: (
    await prisma.$queryRaw<Array<{ r: string }>>(
      Prisma.sql`SELECT (to_jsonb(t) - 'id' - 'created_at' - 'updated_at')::text AS r FROM fantasy_projections t ORDER BY player_id`,
    )
  ).map((row) => row.r),
})
const clear = async () => {
  await prisma.$executeRaw`DELETE FROM "AFProjectionSnapshot"`
  await prisma.$executeRaw`DELETE FROM fantasy_projections`
}

describe.skipIf(!enabled)('projections saved a batch at a time', () => {
  beforeEach(async () => {
    vi.restoreAllMocks()
    await clear()
  })
  afterAll(async () => {
    await clear()
    await prisma.$disconnect()
  })

  const players = Array.from({ length: 100 }, (_, n) => player(n))

  it('stores what saving each row by itself stored, new rows and old ones', async () => {
    const before = players.slice(0, 40).map((p) => player(Number(p.season.playerId.slice(1)), { afProjection: 99, playerName: 'Old' }))
    const startFrom = async () => {
      await clear()
      for (const p of before) {
        await upsertSnapshot(p.season)
        await upsertMirror(p.mirror!)
      }
      // Columns the writer never sets, which another job may have: they must be left alone.
      await prisma.$executeRaw`
        UPDATE "AFProjectionSnapshot" SET "isOutdoorGame" = false, "weatherCacheId" = 'kept', "validUntil" = ${NOW}::timestamp`
    }

    await startFrom()
    for (const p of players) {
      await upsertSnapshot(p.season)
      await upsertSnapshot(p.weekly!)
      await upsertMirror(p.mirror!)
    }
    const oneByOne = await stored()

    await startFrom()
    const ids = await prisma.aFProjectionSnapshot.findMany({ select: { id: true, snapshotLookupKey: true } })
    const outcome = await saveProjectedPlayers(players)
    const batched = await stored()

    expect(outcome.rowsSavedOneByOne).toBe(0)
    expect(outcome.players.every((p) => p.seasonError == null && p.weeklySaved && p.mirrorSaved && p.weeklyError == null)).toBe(true)
    expect(oneByOne.snapshots).toHaveLength(200)
    expect(oneByOne.mirrors).toHaveLength(100)
    expect(batched).toEqual(oneByOne)
    // A row that was there keeps its id.
    const idNow = new Map((await prisma.aFProjectionSnapshot.findMany({ select: { id: true, snapshotLookupKey: true } })).map((r) => [r.snapshotLookupKey, r.id]))
    expect(ids.map((r) => idNow.get(r.snapshotLookupKey))).toEqual(ids.map((r) => r.id))
    expect(new Set(idNow.values()).size).toBe(200)
  })

  it('loses only the bad row when a batch is refused', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    // Postgres cannot store a NUL character in text, so this row is refused however it is saved.
    const batch = [...players.slice(0, 20), player(20, { playerName: 'Bad \u0000 name' }), ...players.slice(21, 30)]
    // Its weekly row and mirror are fine: one bad row is not a bad player.
    batch[20].weekly = player(20).weekly
    batch[20].mirror = player(20).mirror

    const outcome = await saveProjectedPlayers(batch)

    expect(outcome.players.map((p) => p.seasonError == null)).toEqual(batch.map((_, i) => i !== 20))
    expect(String(outcome.players[20].seasonError)).toMatch(/0x00|invalid byte sequence|unsupported Unicode/i)
    expect(outcome.players.every((p) => p.weeklySaved && p.mirrorSaved)).toBe(true)
    expect(outcome.rowsSavedOneByOne).toBe(30)
    const rows = await prisma.aFProjectionSnapshot.findMany({ where: { week: null }, select: { playerId: true } })
    expect(rows.map((r) => r.playerId).sort()).toEqual(batch.filter((_, i) => i !== 20).map((p) => p.season.playerId).sort())
  })

  it('does not mirror a weekly row that was not saved', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const batch = players.slice(0, 5).map((p) => ({ ...p }))
    batch[2].weekly = { ...batch[2].weekly!, playerName: 'Bad \u0000 name' }

    const outcome = await saveProjectedPlayers(batch)

    expect(outcome.players.map((p) => p.weeklySaved)).toEqual([true, true, false, true, true])
    expect(outcome.players.map((p) => p.mirrorSaved)).toEqual([true, true, false, true, true])
    expect(outcome.players[2].seasonError).toBeNull()
    expect(outcome.players[2].weeklyError).not.toBeNull()
    expect(await prisma.fantasyProjection.count()).toBe(4)
  })

  it('keeps the last of two rows for one player, as saving them in turn did', async () => {
    const outcome = await saveProjectedPlayers([player(1), player(2), player(1, { afProjection: 42 })])
    expect(outcome.rowsSavedOneByOne).toBe(0)
    expect(outcome.players.every((p) => p.seasonError == null)).toBe(true)
    const rows = await prisma.aFProjectionSnapshot.findMany({ where: { week: null }, orderBy: { playerId: 'asc' } })
    expect(rows.map((r) => [r.playerId, r.afProjection === 42])).toEqual([['p1', true], ['p2', false]])
  })
})
