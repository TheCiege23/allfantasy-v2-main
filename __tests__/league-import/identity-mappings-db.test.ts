// @vitest-environment node
/**
 * A league's provider ids live in `external_entity_mappings`, not in `League.settings`: the save an
 * import and a refresh use, and the cleanup that takes the old copy out of existing leagues. Against a
 * real PostgreSQL, because both are SQL statements and a mocked one proves nothing about them.
 *
 * Runs only when RUN_SEASON_RECORDS_DB=1 and DATABASE_URL names the disposable local `seasonrecords`
 * database (.github/workflows/season-roster-records-db.yml). It empties two tables between tests.
 */
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

const enabled = process.env.RUN_SEASON_RECORDS_DB === '1'
if (enabled) {
  const target = new URL(process.env.DATABASE_URL ?? 'http://invalid')
  if (!['127.0.0.1', 'localhost'].includes(target.hostname) || target.pathname !== '/seasonrecords') {
    throw new Error('The identity mappings test needs the disposable local seasonrecords database')
  }
}

vi.mock('server-only', () => ({}))

import { prisma } from '@/lib/prisma'
import { saveIdentityMappings } from '@/lib/league-import/identityMappingStore'
import type { ExternalIdentityMapping } from '@/lib/league-import/types'
import { apply, dryRun, restore, summarize } from '../../scripts/cleanup-league-settings-identity-mappings'
import { makeSleeperNormalized } from '../fantasy-os/fixtures/sleeperNormalizedFixture'

const player = (id: string, extra: Partial<ExternalIdentityMapping> = {}): ExternalIdentityMapping => ({
  source_provider: 'sleeper', source_id: id, entity_type: 'player', stable_key: `sleeper:player:${id}`, ...extra,
})

/** Settings with keys of every kind around the list, so "nothing else changed" means something. */
const OTHER_SETTINGS = {
  scoring_settings: { rec: 1, pass_td: 6 }, roster_positions: ['QB', 'RB', 'BN'], publicStandings: true,
  dues_tracker: { enabled: true, entries: [] }, nothing: null,
}

async function league(id: string, list?: unknown): Promise<string> {
  await prisma.league.create({
    data: {
      id, userId: 'importer', platform: 'sleeper', platformLeagueId: id, season: 2026, sport: 'NFL', name: id,
      leagueSize: 2, settings: { ...OTHER_SETTINGS, ...(list === undefined ? {} : { identity_mappings: list as never }) },
    },
  })
  return id
}

const settingsOf = async (id: string) =>
  (await prisma.league.findUniqueOrThrow({ where: { id }, select: { settings: true } })).settings as Record<string, unknown>

const saved = (leagueId: string) =>
  prisma.externalEntityMapping.findMany({ where: { leagueId }, orderBy: { sourceId: 'asc' } })

const withMappings = (sourceId: string, mappings: ExternalIdentityMapping[]) => ({
  ...makeSleeperNormalized({ leagueId: sourceId, season: 2026 }), identity_mappings: mappings,
})

describe.runIf(enabled)('identity mappings on a real database', () => {
  beforeEach(async () => {
    await prisma.externalEntityMapping.deleteMany({})
    await prisma.league.deleteMany({})
    await prisma.tenant.upsert({ where: { id: 'allfantasy' }, update: {}, create: { id: 'allfantasy', name: 'AllFantasy', slug: 'allfantasy' } as never })
    await prisma.appUser.upsert({ where: { id: 'importer' }, update: {}, create: { id: 'importer', email: 'importer@test.invalid', username: 'importer' } })
  })
  afterAll(async () => {
    await prisma.externalEntityMapping.deleteMany({})
    await prisma.league.deleteMany({})
    await prisma.$disconnect()
  })

  describe('saving', () => {
    it('writes new rows once, then nothing, then only what changed', async () => {
      const id = await league('save')
      expect(await saveIdentityMappings(id, [player('1'), player('2'), player('2')])).toBe(2)
      expect(await saveIdentityMappings(id, [player('1'), player('2')])).toBe(0)

      // One player gains a foreign id, one is new.
      const changed = [player('1', { external_ids: { espn: '77' } } as never), player('2'), player('3')]
      expect(await saveIdentityMappings(id, changed)).toBe(2)
      expect((await saved(id)).map((row) => [row.provider, row.entityType, row.sourceId, row.metadata])).toEqual([
        ['sleeper', 'player', '1', { stable_key: 'sleeper:player:1', external_ids: { espn: '77' } }],
        ['sleeper', 'player', '2', { stable_key: 'sleeper:player:2' }],
        ['sleeper', 'player', '3', { stable_key: 'sleeper:player:3' }],
      ])
    })

    it('keeps an AllFantasy id and an import run that are already on the row', async () => {
      const id = await league('keep')
      const run = await prisma.importRun.create({
        data: { userId: 'importer', provider: 'sleeper', sourceLeagueId: 'keep', season: 2026, status: 'completed', idempotencyKey: `keep-${Date.now()}` } as never,
      })
      await saveIdentityMappings(id, [player('1', { af_id: 'af-1' })])
      await prisma.externalEntityMapping.updateMany({ where: { leagueId: id }, data: { runId: run.id } })
      await saveIdentityMappings(id, [player('1', { external_ids: { espn: '9' } } as never)])
      expect(await saved(id)).toMatchObject([{ internalId: 'af-1', confidence: 1, runId: run.id }])
      await prisma.importRun.delete({ where: { id: run.id } })
    })
  })

  it('a refresh saves new players to the table and adds no list to settings', async () => {
    const { applySleeperScopeToLeague } = await import('@/lib/import-os/collector/applySleeperLeagueSync')
    const id = await league('refresh')
    await applySleeperScopeToLeague({
      leagueId: id, scope: 'league_state', normalized: withMappings('refresh', [player('1'), player('2')]),
    })
    expect((await saved(id)).map((row) => row.sourceId)).toEqual(['1', '2'])
    const settings = await settingsOf(id)
    expect(settings).not.toHaveProperty('identity_mappings')
    expect(settings).toMatchObject({ publicStandings: true, dues_tracker: OTHER_SETTINGS.dues_tracker })
  })

  it('importing into an existing league moves its old list to the table and drops the copy', async () => {
    const { applyImportedLeagueToExistingLeague } = await import('@/lib/league-import/LeagueImportToExistingService')
    const id = await league('into', [player('old'), player('both')])
    await applyImportedLeagueToExistingLeague({
      leagueId: id, provider: 'sleeper', normalized: withMappings('into', [player('both'), player('new')]),
      apply: { rosters: false, draftPicks: false },
    })
    expect((await saved(id)).map((row) => row.sourceId)).toEqual(['both', 'new', 'old'])
    expect(await settingsOf(id)).not.toHaveProperty('identity_mappings')
    expect(await settingsOf(id)).toMatchObject({ publicStandings: true, dues_tracker: OTHER_SETTINGS.dues_tracker })
  })

  describe('the cleanup script', () => {
    const listed = [player('1'), player('2', { external_ids: { espn: '5' } } as never)]

    async function everyKind() {
      const ready = await league('a-ready', listed)
      await saveIdentityMappings(ready, listed)
      const partly = await league('b-partly', listed)
      await saveIdentityMappings(partly, listed.slice(0, 1))
      await league('c-only-in-settings', listed)
      // The row is there, but without the foreign id only the settings copy has.
      const poorer = await league('d-poorer-row', listed)
      await saveIdentityMappings(poorer, [player('1'), player('2')])
      // A field the table has no place for.
      const unknownField = await league('e-unknown-field', [{ ...player('1'), note: 'kept by hand' }])
      await saveIdentityMappings(unknownField, [player('1')])
      await league('f-empty', [])
      await league('g-not-a-list', { odd: true })
      await league('h-none')
    }

    it('the dry run sorts every league correctly and changes nothing', async () => {
      await everyKind()
      const before = await prisma.league.findMany({ orderBy: { id: 'asc' }, select: { id: true, settings: true, updatedAt: true } })
      const report = summarize(await dryRun(prisma, 3))
      expect(report).toMatchObject({
        leaguesWithList: 7,
        ready: { leagues: 2, entries: 2 },
        partlyInTable: { leagues: 2, missing: 2 },
        onlyInSettings: { leagues: 2, entries: 3 },
        unreadable: { leagues: 1 },
      })
      expect(report.ready.bytes).toBeGreaterThan(0)
      expect(report.settingsBytesNow).toBeGreaterThan(report.ready.bytes)
      expect(await prisma.league.findMany({ orderBy: { id: 'asc' }, select: { id: true, settings: true, updatedAt: true } })).toEqual(before)
    })

    it('removes only the lists the table can give back, and nothing else on the row', async () => {
      await everyKind()
      const before = await prisma.league.findMany({ orderBy: { id: 'asc' } })
      const recorded: string[] = []
      expect(await apply(prisma, { batch: 3, record: (ids) => recorded.push(...ids) })).toBe(2)
      expect(recorded).toEqual(['a-ready', 'f-empty'])

      const after = await prisma.league.findMany({ orderBy: { id: 'asc' } })
      expect(after).toEqual(before.map((row) =>
        recorded.includes(row.id) ? { ...row, settings: OTHER_SETTINGS } : row))
      // A second run has nothing left to do.
      expect(await apply(prisma, { batch: 3, record: (ids) => recorded.push(...ids) })).toBe(0)
      expect(recorded).toHaveLength(2)
    })

    it('restore puts the list back as it was, and leaves other leagues alone', async () => {
      await everyKind()
      const before = await prisma.league.findMany({ orderBy: { id: 'asc' } })
      const recorded: string[] = []
      await apply(prisma, { record: (ids) => recorded.push(...ids) })
      // `f-empty` held an empty list and has no rows, so it stays without one.
      expect(await restore(prisma, [...recorded, 'b-partly', 'no-such-league'])).toBe(1)
      const after = await prisma.league.findMany({ orderBy: { id: 'asc' } })
      expect(after).toEqual(before.map((row) => (row.id === 'f-empty' ? { ...row, settings: OTHER_SETTINGS } : row)))
    })
  })
})
