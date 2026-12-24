// @vitest-environment node
/**
 * Existing Fantrax NBA, NHL and MLB seasons are corrected to the period calendar their import stored,
 * against a real PostgreSQL: the real query, the real writes, and the real re-import path.
 *
 * ⚠ WHY A DATABASE. Which seasons are found, and which are left alone, is decided in SQL. A stubbed query
 * would pass whatever it said.
 *
 * Runs only when RUN_FANTRAX_SEASON_DB=1 and DATABASE_URL is a local, disposable database whose name ends
 * in `fantraxseason` or `yahoopaste` (.github/workflows/yahoo-paste-live-db.yml). It deletes its own rows.
 *
 *   createdb fantraxseason
 *   export DATABASE_URL=postgresql://…@127.0.0.1:5432/fantraxseason DIRECT_URL=$DATABASE_URL
 *   node scripts/prisma-cli-guard.cjs db push --skip-generate
 *   RUN_FANTRAX_SEASON_DB=1 npx vitest run __tests__/league-import/fantrax-season-calendar.db.integration.test.ts
 */
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

const enabled = process.env.RUN_FANTRAX_SEASON_DB === '1'
if (enabled) {
  const target = new URL(process.env.DATABASE_URL ?? 'http://invalid')
  if (!['127.0.0.1', 'localhost'].includes(target.hostname) || !/^\/[a-z0-9]*(fantraxseason|yahoopaste)$/.test(target.pathname)) {
    throw new Error('The Fantrax season calendar test needs a disposable local fantraxseason database')
  }
}

vi.mock('server-only', () => ({}))

import { prisma } from '@/lib/prisma'
import { materializeRedraftSeasonForImportedLeague } from '@/lib/league-import/canonicalSeasonMaterialization'
import { alignFantraxSeasonCalendars } from '@/lib/league-import/fantrax/fantraxSeasonCalendar'

const USER = 'fantrax-calendar-importer'
const PREFIX = 'fantrax-calendar-'

type Seed = {
  sport?: 'NBA' | 'NHL' | 'MLB' | 'NFL' | 'SOCCER'
  platform?: string
  periods?: object | null
  settings?: object
  playoffStartWeek?: number | null
  status?: string
  matchup?: boolean
  /** The season row's own year, when it is not the league's. */
  seasonYear?: number
}

/** A league as the old import left it: Fantrax's periods in settings, and a season built from column default 14. */
async function seed(name: string, over: Seed = {}) {
  const id = PREFIX + name
  await prisma.league.create({
    data: {
      id, userId: USER, platform: over.platform ?? 'fantrax', platformLeagueId: `src-${id}`, sport: over.sport ?? 'NBA',
      season: 2026, status: over.status ?? 'in_season',
      ...(over.playoffStartWeek === undefined ? {} : { playoffStartWeek: over.playoffStartWeek }),
      settings: { ...(over.periods === null ? {} : { fantrax_settings: over.periods ?? { lastPeriod: 21, firstPlayoffPeriod: 20 } }), ...over.settings },
    },
  })
  const season = await prisma.redraftSeason.create({
    data: {
      leagueId: id, sport: over.sport ?? 'NBA', season: over.seasonYear ?? 2026, status: over.status ?? 'in_season',
      totalWeeks: 13, playoffStartWeek: 14, currentWeek: over.status === 'complete' ? 13 : 1,
    },
  })
  if (over.matchup) {
    const roster = await prisma.redraftRoster.create({ data: { seasonId: season.id, leagueId: id, ownerId: 'a', ownerName: 'A' } })
    await prisma.redraftMatchup.create({ data: { seasonId: season.id, leagueId: id, week: 1, homeRosterId: roster.id } })
  }
  return id
}
const calendar = (leagueId: string) =>
  prisma.redraftSeason.findFirstOrThrow({ where: { leagueId }, select: { totalWeeks: true, playoffStartWeek: true, currentWeek: true } })
const UNTOUCHED = { totalWeeks: 13, playoffStartWeek: 14, currentWeek: 1 }

async function clean() {
  await prisma.league.deleteMany({ where: { id: { startsWith: PREFIX } } })
}

describe.skipIf(!enabled)('existing Fantrax seasons follow the stored period calendar', () => {
  beforeEach(async () => {
    await clean()
    await prisma.tenant.upsert({ where: { id: 'allfantasy' }, create: { id: 'allfantasy', slug: 'allfantasy', name: 'AllFantasy' }, update: {} })
    await prisma.appUser.upsert({ where: { id: USER }, create: { id: USER, email: `${USER}@example.test`, username: USER }, update: {} })
  })
  afterAll(async () => {
    if (!enabled) return
    await clean()
    await prisma.appUser.deleteMany({ where: { id: USER } })
    await prisma.$disconnect()
  })

  it('🛑 the sync pass corrects every sport once, and the next pass writes nothing', async () => {
    const nba = await seed('nba')
    const nhl = await seed('nhl', { sport: 'NHL', periods: { lastPeriod: 27, firstPlayoffPeriod: 25 } })
    const mlb = await seed('mlb', { sport: 'MLB', periods: { lastPeriod: 26, playoffs: { used: false } } })
    const none = await seed('no-periods', { periods: null })
    const done = await seed('complete', { status: 'complete' })

    expect(await alignFantraxSeasonCalendars()).toEqual({ checked: 5, corrected: 5 })
    expect(await calendar(nba)).toEqual({ totalWeeks: 21, playoffStartWeek: 20, currentWeek: 1 })
    expect(await calendar(nhl)).toEqual({ totalWeeks: 27, playoffStartWeek: 25, currentWeek: 1 })
    expect(await calendar(mlb)).toEqual({ totalWeeks: 26, playoffStartWeek: 27, currentWeek: 1 })
    expect(await calendar(none)).toEqual({ totalWeeks: 25, playoffStartWeek: 23, currentWeek: 1 })
    expect(await calendar(done)).toEqual({ totalWeeks: 21, playoffStartWeek: 20, currentWeek: 21 })

    expect(await alignFantraxSeasonCalendars()).toEqual({ checked: 5, corrected: 0 })
  })

  it('leaves alone what is not Fantrax’s to set', async () => {
    const untouched = await Promise.all([
      seed('espn', { platform: 'espn' }),
      seed('native', { platform: 'allfantasy' }),
      seed('nfl', { sport: 'NFL' }),
      seed('soccer', { sport: 'SOCCER' }),
      seed('official', { settings: { switching: { official: { at: '2026-12-01T00:00:00.000Z', byUserId: USER } } } }),
      seed('own-schedule', { matchup: true }),
      seed('last-year', { seasonYear: 2025 }),
      // Nothing stored, and somebody set the week: 14 is the only value that means "nobody said".
      seed('chosen', { periods: null, playoffStartWeek: 18 }),
    ])
    expect((await alignFantraxSeasonCalendars()).corrected).toBe(0)
    for (const id of untouched) expect(await calendar(id)).toEqual(UNTOUCHED)
  })

  it('🛑 a re-import corrects its own season, and only its own', async () => {
    const mine = await seed('mine')
    const other = await seed('other')
    expect(await materializeRedraftSeasonForImportedLeague(mine)).toMatchObject({ created: false })
    expect(await calendar(mine)).toMatchObject({ totalWeeks: 21, playoffStartWeek: 20 })
    expect(await calendar(other)).toEqual(UNTOUCHED)
  })

  it('follows Fantrax when a commissioner changes the calendar there', async () => {
    const id = await seed('moved')
    await alignFantraxSeasonCalendars()
    await prisma.league.update({ where: { id }, data: { settings: { fantrax_settings: { lastPeriod: 22 } } } })
    expect(await alignFantraxSeasonCalendars()).toEqual({ checked: 1, corrected: 1 })
    expect(await calendar(id)).toMatchObject({ totalWeeks: 22, playoffStartWeek: 23 })
  })
})
