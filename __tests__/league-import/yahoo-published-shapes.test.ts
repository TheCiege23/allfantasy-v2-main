/**
 * The nesting Yahoo's JSON really uses, as read by two published clients (npm `yahoo-fantasy` 5.4.1
 * and PyPI `yahoo_fantasy_api` 2.12.3). SYNTHETIC values in a published layout, not a capture: see
 * contracts/yahoo/GAPS.md. The older Yahoo tests use a flatter layout these parsers also accept,
 * which is how an importer that read zero players from a real roster stayed green.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/prisma', () => ({ prisma: {} }))
vi.mock('@/lib/yahoo/yahooCredentialStore', () => ({
  YahooImportConnectionError: class extends Error {},
  loadYahooCredential: vi.fn(async (userId: string) => ({ userId, accessToken: 't', refreshToken: null })),
  refreshYahooCredential: vi.fn(async () => 't'),
}))

import {
  fetchYahooLeagueForImport,
  parseYahooRosterForTest,
  parseYahooTransactions,
} from '@/lib/league-import/yahoo/YahooLeagueFetchService'

const KEY = '461.l.777'
const T1 = `${KEY}.t.1`
const T2 = `${KEY}.t.2`

const teamMeta = (key: string, guid: string, commissioner = false) => [
  { team_key: key },
  { team_id: key.split('.t.')[1] },
  { name: `Team ${key.slice(-1)}` },
  [],
  { waiver_priority: 1 },
  { faab_balance: '87' },
  { managers: [{ manager: { manager_id: key.slice(-1), nickname: `M${key.slice(-1)}`, guid, ...(commissioner ? { is_commissioner: '1' } : {}) } }] },
]

const rosterBody = (teamKey: string, slots: Array<[string, string]>) => ({
  fantasy_content: {
    team: [
      teamMeta(teamKey, 'g'),
      {
        roster: {
          coverage_type: 'week',
          week: '3',
          is_editable: 0,
          '0': {
            players: {
              ...Object.fromEntries(
                slots.map(([id, slot], i) => [
                  String(i),
                  {
                    player: [
                      [
                        { player_key: `461.p.${id}` },
                        { player_id: id },
                        { name: { full: `Player ${id}` } },
                        [],
                        { editorial_team_abbr: 'Buf' },
                        { display_position: 'WR' },
                        { eligible_positions: [{ position: 'WR' }, { position: 'W/R/T' }] },
                      ],
                      { selected_position: [{ coverage_type: 'week', week: '3' }, { position: slot }, { is_flex: 0 }] },
                    ],
                  },
                ]),
              ),
              count: slots.length,
            },
          },
        },
      },
    ],
  },
})

const matchup = (week: string) => ({
  matchup: {
    week,
    week_start: '2026-09-09',
    week_end: '2026-09-14',
    status: 'postevent',
    is_playoffs: '0',
    is_consolation: '0',
    '0': {
      teams: {
        '0': { team: [teamMeta(T1, 'g1'), { team_points: { coverage_type: 'week', week, total: '101.5' } }] },
        '1': { team: [teamMeta(T2, 'g2'), { team_points: { coverage_type: 'week', week, total: '88.2' } }] },
        count: 2,
      },
    },
  },
})

const txPlayer = (id: string, data: unknown) => ({
  player: [[{ player_key: `461.p.${id}` }, { name: { full: `Player ${id}` } }, { display_position: 'RB' }], { transaction_data: data }],
})

const transactions = {
  fantasy_content: {
    league: [
      { league_key: KEY },
      {
        transactions: {
          '0': {
            transaction: [
              { transaction_key: `${KEY}.tr.2`, type: 'add/drop', status: 'successful', timestamp: '1760000000' },
              {
                players: {
                  '0': txPlayer('10', [{ type: 'add', source_type: 'freeagents', destination_team_key: T1 }]),
                  '1': txPlayer('11', { type: 'drop', source_team_key: T1, destination_type: 'waivers' }),
                  count: 2,
                },
              },
            ],
          },
          '1': {
            transaction: [
              { transaction_key: `${KEY}.tr.1`, type: 'trade', status: 'successful', timestamp: '1760000000' },
              {
                players: {
                  '0': txPlayer('20', [{ type: 'trade', source_team_key: T1, destination_team_key: T2 }]),
                  count: 1,
                },
              },
            ],
          },
          count: 2,
        },
      },
    ],
  },
}

const league = (extra?: Record<string, unknown>) => ({
  fantasy_content: {
    league: [
      { league_key: KEY, league_id: '777', name: 'Gridiron', season: '2026', num_teams: 2, game_code: 'nfl', start_week: '1', current_week: '1', end_week: '1' },
      ...(extra ? [extra] : []),
    ],
  },
})

const realFetch = global.fetch
afterEach(() => {
  global.fetch = realFetch
})

function stub(rosterFor: (teamKey: string) => unknown) {
  const bodies: Array<[RegExp, (url: string) => unknown]> = [
    [/users;use_login=1\?/, () => ({ fantasy_content: { users: { '0': { user: [{ guid: 'g1' }] }, count: 1 } } })],
    [/\/settings\?/, () => league({
      settings: [
        {
          draft_type: 'live',
          scoring_type: 'head',
          roster_positions: [{ roster_position: { position: 'QB', count: 1 } }, { roster_position: { position: 'BN', count: '6' } }],
          stat_categories: { stats: [{ stat: { stat_id: 4, enabled: '1', name: 'Passing Yards', display_name: 'Pass Yds' } }] },
          stat_modifiers: { stats: [{ stat: { stat_id: 4, value: '0.04' } }] },
        },
      ],
    })],
    [/\/standings\?/, () => league({
      standings: [
        {
          teams: {
            '0': {
              team: [
                teamMeta(T1, 'g1', true),
                { team_points: { coverage_type: 'season', total: '101.5' } },
                { team_standings: { rank: 1, outcome_totals: { wins: '1', losses: 0, ties: 0 } } },
              ],
            },
            count: 1,
          },
        },
      ],
    })],
    [/\/teams\?/, () => league({ teams: { '0': { team: [teamMeta(T1, 'g1', true)] }, '1': { team: [teamMeta(T2, 'g2')] }, count: 2 } })],
    [/\/transactions;.*start=0/, () => transactions],
    [/\/draftresults\?/, () => league({ draft_results: { '0': { draft_result: { pick: 1, round: 1, team_key: T1, player_key: '461.p.1' } }, count: 1 } })],
    [/\/matchups;/, () => ({ fantasy_content: { team: [teamMeta(T1, 'g1'), { matchups: { '0': matchup('1'), count: 1 } }] } })],
    [/\/roster\/players\?/, (url) => rosterFor(/team\/([^/]+)\//.exec(url)![1])],
    [/\/league\/[^/]+\?format=json$/, () => league()],
  ]
  global.fetch = vi.fn(async (input: unknown) => {
    const url = String(input)
    const body = bodies.find(([re]) => re.test(url))?.[1](url) ?? { fantasy_content: {} }
    return new Response(JSON.stringify(body), { status: 200 })
  }) as unknown as typeof fetch
}

describe('Yahoo published response layout', () => {
  it('reads players and their lineup slots from a roster', () => {
    const out = parseYahooRosterForTest(rosterBody(T1, [['1', 'WR'], ['2', 'BN'], ['3', 'IR']]))
    expect(out.playerIds).toEqual(['461.p.1', '461.p.2', '461.p.3'])
    expect(out.starterIds).toEqual(['461.p.1'])
    expect(out.reserveIds).toEqual(['461.p.3'])
    expect(out.playerMap['461.p.1']).toMatchObject({ name: 'Player 1', position: 'WR', team: 'Buf' })
  })

  it('reads an undrafted team as empty, and refuses a body with no players list', () => {
    const empty = { fantasy_content: { team: [teamMeta(T1, 'g'), { roster: { '0': { players: [] } } }] } }
    expect(parseYahooRosterForTest(empty).playerIds).toEqual([])
    expect(() => parseYahooRosterForTest({ fantasy_content: {} })).toThrow(/no players list/)
  })

  it('reads who was added, dropped and traded, whether transaction_data is an array or an object', () => {
    const [move, trade] = parseYahooTransactions(transactions)
    expect(move).toMatchObject({ adds: { '461.p.10': T1 }, drops: { '461.p.11': T1 } })
    expect(trade).toMatchObject({ adds: { '461.p.20': T2 }, drops: { '461.p.20': T1 } })
  })

  it('imports a whole league: settings, standings, rosters, scores, draft and the viewer', async () => {
    stub((key) => rosterBody(key, [['1', 'QB'], ['2', 'BN']]))
    const out = await fetchYahooLeagueForImport('u1', KEY)

    expect(out.settings?.rosterPositions).toEqual([{ position: 'QB', count: 1 }, { position: 'BN', count: 6 }])
    expect(out.settings?.statModifiers).toEqual([{ statId: '4', value: 0.04 }])
    expect(out.settings?.statCategories).toHaveLength(1)
    expect(out.teams).toHaveLength(2)
    expect(out.teams[0]).toMatchObject({ wins: 1, rank: 1, pointsFor: 101.5, pointsAgainst: 88.2, faabBalance: 87, starterPlayerIds: ['461.p.1'], rosterFetchStatus: 'fetched' })
    expect(out.schedule).toEqual([
      expect.objectContaining({ week: 1, matchups: [expect.objectContaining({ teamKey1: T1, teamKey2: T2, points1: 101.5, points2: 88.2 })] }),
    ])
    expect(out.draftPicks).toHaveLength(1)
    expect(out.transactions).toHaveLength(2)
    expect(out.viewerTeamKey).toBe(T1)
    expect(out.commissionerTeamKeys).toEqual([T1])
  })

  it('marks a team whose roster could not be read as failed, never as empty', async () => {
    stub((key) => (key === T2 ? { fantasy_content: {} } : rosterBody(key, [['1', 'QB']])))
    const out = await fetchYahooLeagueForImport('u1', KEY)
    expect(out.failedRosterTeamKeys).toEqual([T2])
  })
})
