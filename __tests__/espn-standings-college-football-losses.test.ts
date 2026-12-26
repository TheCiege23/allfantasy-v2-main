import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * College football losses, from ESPN's real response to the screens that read them.
 *
 * ESPN sends college football `wins` but NO `losses` figure: the record is text in an `overall`
 * entry ("9-3"). The writer looked only for `losses`, so all 138 teams were stored with none and
 * Chimmy's standings tool called every one of them undefeated (found 2026-12-25).
 *
 * The fixture is a trimmed real capture: Wake Forest 12-1 and James Madison 9-3.
 */

const upsert = vi.hoisted(() => vi.fn())
const findMany = vi.hoisted(() => vi.fn())

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: { sportsDataCache: { upsert, findMany }, $queryRaw: vi.fn() } }))

import { buildRealStandingsContext } from '@/lib/chimmy/tools/realStatsTools'
import { loadBracketTeamProfiles } from '@/lib/playoffs/teamIntelligence'
import { syncEspnStandingsToDb } from '@/lib/standings/espnStandings'

const FIXTURE = JSON.parse(
  readFileSync(join(process.cwd(), 'contracts/espn/fixtures/standings.NCAAF.json'), 'utf8'),
)
const NOW = new Date('2026-12-26T12:00:00Z')

function espnAnswers(payload: unknown) {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => payload }) as unknown as Response))
}

/** The rows the writer stored, keyed as the cache keys them. */
const stored = () =>
  upsert.mock.calls.map(([call]) => ({ key: call.where.cacheKey as string, data: call.create.data }))

function oneTeam(stats: unknown[]) {
  const entry = { team: { abbreviation: 'TST', displayName: 'Test Team' }, stats }
  return { season: { year: 2026 }, children: [{ name: 'Test Conference', standings: { entries: [entry] } }] }
}

async function storedLosses(sport: string, stats: unknown[]) {
  upsert.mockClear()
  espnAnswers(oneTeam(stats))
  await syncEspnStandingsToDb({ sport, now: NOW })
  expect(upsert).toHaveBeenCalledTimes(1)
  return stored()[0].data.lost
}

describe('college football losses', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    upsert.mockResolvedValue({})
  })

  it('stores the losses from the overall record, not the division ones', async () => {
    espnAnswers(FIXTURE)
    await syncEspnStandingsToDb({ sport: 'NCAAF', now: NOW })

    const rows = Object.fromEntries(stored().map((r) => [r.key, r.data]))
    expect(rows['NCAAF:standings:2026:WAKE']).toMatchObject({ won: 12, lost: 1 })
    // divisionLosses is 1 for this team, so 3 can only have come from the overall record.
    expect(rows['NCAAF:standings:2026:JMU']).toMatchObject({ won: 9, lost: 3 })
  })

  it('Chimmy and the playoff bracket then show the real record', async () => {
    espnAnswers(FIXTURE)
    await syncEspnStandingsToDb({ sport: 'NCAAF', now: NOW })
    const rows = stored()

    const db = {
      $queryRaw: async (sql: { text: string }) =>
        sql.text.includes('max(split_part') ? [{ season: '2026' }] : rows,
    } as never
    const chimmy = await buildRealStandingsContext({ sport: 'college football' }, db)
    expect(chimmy).toContain('- James Madison Dukes 9-3 (PF 494, PA 249)')
    expect(chimmy).not.toMatch(/losses unknown/i)

    findMany.mockResolvedValue(rows)
    const profiles = await loadBracketTeamProfiles('ncaaf', 2026, ['Wake Forest Demon Deacons'])
    expect(profiles['Wake Forest Demon Deacons']).toMatchObject({ won: 12, lost: 1, winPercentage: 92.3 })
  })

  it('a `losses` figure still wins wherever ESPN sends one', async () => {
    const lost = await storedLosses('NFL', [
      { name: 'wins', value: 10 },
      { name: 'losses', value: 5 },
      { name: 'overall', summary: '10-99' },
    ])
    expect(lost).toBe(5)
  })

  it('no losses and no readable record stays unknown, never 0', async () => {
    expect(await storedLosses('NCAAF', [{ name: 'wins', value: 4 }])).toBeNull()
    expect(await storedLosses('NCAAF', [{ name: 'wins', value: 4 }, { name: 'overall', summary: '-' }])).toBeNull()
  })
})
