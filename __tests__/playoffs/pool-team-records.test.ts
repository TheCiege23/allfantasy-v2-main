import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Every team in a playoff pool shows its own season record.
 *
 * A college pool names schools as the rankings do ("Georgia"); standings rows were stored under
 * ESPN's full name only ("Georgia Bulldogs"). A name that began several of those matched none, so 5 of
 * the 12 teams in the 2026 field (Georgia, Texas, Miami, Utah, Iowa) had no record on the page.
 */

const upsert = vi.hoisted(() => vi.fn())
const findMany = vi.hoisted(() => vi.fn())

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: { sportsDataCache: { upsert, findMany } } }))

import { loadBracketTeamProfiles } from '@/lib/playoffs/teamIntelligence'
import { syncEspnStandingsToDb } from '@/lib/standings/espnStandings'

const NOW = new Date('2026-12-27T12:00:00Z')

/** As ESPN sends them. The records are examples. */
type Team = [abbreviation: string, location: string, nickname: string, record: string]

const FIELD: Team[] = [
  ['UGA', 'Georgia', 'Bulldogs', '12-1'],
  ['GT', 'Georgia Tech', 'Yellow Jackets', '3-9'],
  ['GASO', 'Georgia Southern', 'Eagles', '10-4'],
  ['GAST', 'Georgia State', 'Panthers', '5-7'],
  ['TEX', 'Texas', 'Longhorns', '11-3'],
  ['TA&M', 'Texas A&M', 'Aggies', '4-8'],
  ['TTU', 'Texas Tech', 'Red Raiders', '11-2'],
  ['TXST', 'Texas State', 'Bobcats', '8-5'],
  ['MIA', 'Miami', 'Hurricanes', '12-2'],
  ['M-OH', 'Miami (OH)', 'RedHawks', '9-5'],
  ['UTAH', 'Utah', 'Utes', '13-0'],
  ['USU', 'Utah State', 'Aggies', '5-8'],
  ['IOWA', 'Iowa', 'Hawkeyes', '11-2'],
  ['ISU', 'Iowa State', 'Cyclones', '6-7'],
  ['ND', 'Notre Dame', 'Fighting Irish', '11-1'],
]

/** Runs ESPN-shaped standings through the real writer, then serves the stored rows to the page. */
async function store(sport: string, teams: Team[]) {
  const entries = teams.map(([abbreviation, location, name, record]) => ({
    team: { abbreviation, location, name, displayName: `${location} ${name}` },
    stats: [
      { name: 'wins', value: Number(record.split('-')[0]) },
      { name: 'overall', summary: record },
    ],
  }))
  const payload = { season: { year: 2026 }, children: [{ name: 'Conference', standings: { entries } }] }
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => payload }) as unknown as Response))
  await syncEspnStandingsToDb({ sport, now: NOW })
  const rows = upsert.mock.calls.map(([call]) => ({ data: call.create.data as Record<string, unknown> }))
  findMany.mockResolvedValue(rows)
  return rows
}

const records = (profiles: Awaited<ReturnType<typeof loadBracketTeamProfiles>>) =>
  Object.fromEntries(Object.entries(profiles).map(([name, p]) => [name, `${p.won}-${p.lost}`]))

describe('season records in a playoff pool', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    upsert.mockResolvedValue({})
  })

  it('gives a school its own record when other schools share its first word', async () => {
    await store('NCAAF', FIELD)
    const names = ['Georgia', 'Texas', 'Texas Tech', 'Miami', 'Utah', 'Iowa', 'Notre Dame']

    expect(records(await loadBracketTeamProfiles('ncaaf', 2026, names))).toEqual({
      Georgia: '12-1',
      Texas: '11-3',
      'Texas Tech': '11-2',
      Miami: '12-2',
      Utah: '13-0',
      Iowa: '11-2',
      'Notre Dame': '11-1',
    })
  })

  it('stores the school from a real ESPN response', async () => {
    const real = JSON.parse(readFileSync(join(process.cwd(), 'contracts/espn/fixtures/standings.NCAAF.json'), 'utf8'))
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => real }) as unknown as Response))
    await syncEspnStandingsToDb({ sport: 'NCAAF', now: NOW })

    const stored = upsert.mock.calls.map(([call]) => [call.create.data.teamName, call.create.data.location])
    expect(stored).toEqual([
      ['Wake Forest Demon Deacons', 'Wake Forest'],
      ['James Madison Dukes', 'James Madison'],
    ])
  })

  it('still finds a full name or a nickname, and never guesses between two teams in one city', async () => {
    await store('NFL', [
      ['NYG', 'New York', 'Giants', '6-10'],
      ['NYJ', 'New York', 'Jets', '7-9'],
      ['BUF', 'Buffalo', 'Bills', '12-4'],
    ])
    const names = ['New York', 'New York Giants', 'Jets', 'Buffalo']

    expect(records(await loadBracketTeamProfiles('nfl', 2026, names))).toEqual({
      'New York Giants': '6-10',
      Jets: '7-9',
      Buffalo: '12-4',
    })
  })

  it('reads rows stored before the school was kept as it did before', async () => {
    const rows = await store('NCAAF', FIELD)
    findMany.mockResolvedValue(rows.map(({ data }) => ({ data: { ...data, location: undefined } })))

    expect(records(await loadBracketTeamProfiles('ncaaf', 2026, ['Georgia', 'Notre Dame']))).toEqual({
      'Notre Dame': '11-1',
    })
  })
})
