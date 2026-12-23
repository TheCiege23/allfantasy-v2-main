/**
 * @vitest-environment node
 *
 * 🛑 THE FIRST LEAGUE IMPORTED THROUGH YAHOO'S API CAME BACK WITH EVERY GUID HIDDEN.
 *
 * Production, 2026-12-23: all ten teams carried `guid: "--hidden--"`, and so did the signed-in
 * account. The importer compared the two, found them "equal", and took the first team in the list
 * as the importer's own. It then stored that one string as every manager's id, so the importer was
 * handed all ten teams.
 *
 * These drive the real `fetchYahooLeagueForImport`, `fetchYahooActivityForSync` and `YahooAdapter`
 * against Yahoo's published response layout with exactly those values. SYNTHETIC values in a
 * published layout, not a capture: contracts/yahoo/GAPS.md, Y-04.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/prisma', () => ({ prisma: {} }))
vi.mock('@/lib/yahoo/yahooCredentialStore', () => ({
  YahooImportConnectionError: class extends Error {},
  loadYahooCredential: vi.fn(async (userId: string) => ({ userId, accessToken: 't', refreshToken: null })),
  refreshYahooCredential: vi.fn(async () => 't'),
}))
// Player ids are another test's subject; left as Yahoo's own keys here.
vi.mock('@/lib/league-import/yahoo/snapshot/yahooSnapshotPlayerIdResolver', () => ({
  resolveYahooConnectedPlayerIds: vi.fn(async (payload: unknown) => ({ payload, coverage: null })),
}))

import { fetchYahooActivityForSync, fetchYahooLeagueForImport } from '@/lib/league-import/yahoo/YahooLeagueFetchService'
import { YahooAdapter } from '@/lib/league-import/adapters/yahoo/YahooAdapter'

const KEY = '470.l.1361311'
const T = (n: number) => `${KEY}.t.${n}`
const HIDDEN = '--hidden--'

type TeamSpec = {
  n: number
  guid?: string
  nickname?: string
  /** `is_owned_by_current_login` on the team. */
  owned?: boolean
  /** `is_current_login` on the manager. */
  currentLogin?: boolean
  commissioner?: boolean
}

const teamMeta = (spec: TeamSpec) => [
  { team_key: T(spec.n) },
  { team_id: String(spec.n) },
  { name: `Team ${spec.n}` },
  ...(spec.owned ? [{ is_owned_by_current_login: 1 }] : []),
  [],
  { waiver_priority: spec.n },
  {
    managers: [
      {
        manager: {
          manager_id: String(spec.n),
          nickname: spec.nickname ?? `Manager ${spec.n}`,
          guid: spec.guid ?? HIDDEN,
          ...(spec.commissioner ? { is_commissioner: '1' } : {}),
          ...(spec.currentLogin ? { is_current_login: '1' } : {}),
        },
      },
    ],
  },
]

const rosterBody = (spec: TeamSpec) => ({
  fantasy_content: {
    team: [
      teamMeta(spec),
      {
        roster: {
          coverage_type: 'week',
          week: '1',
          '0': {
            players: {
              '0': {
                player: [
                  [
                    { player_key: `470.p.${spec.n}00` },
                    { player_id: `${spec.n}00` },
                    { name: { full: `Player ${spec.n}` } },
                    { editorial_team_abbr: 'Buf' },
                    { display_position: 'QB' },
                    { eligible_positions: [{ position: 'QB' }] },
                  ],
                  { selected_position: [{ coverage_type: 'week', week: '1' }, { position: 'QB' }] },
                ],
              },
              count: 1,
            },
          },
        },
      },
    ],
  },
})

const league = (extra?: Record<string, unknown>) => ({
  fantasy_content: {
    league: [
      { league_key: KEY, league_id: '1361311', name: 'Gridiron', season: '2026', num_teams: 4, game_code: 'nfl', start_week: '1', current_week: '1', end_week: '1' },
      ...(extra ? [extra] : []),
    ],
  },
})

/** `users;use_login=1/games;game_keys=470/teams`: the account's own teams, in the published nesting. */
const ownTeams = (teamKeys: string[]) => ({
  fantasy_content: {
    users: {
      '0': {
        user: [
          { guid: HIDDEN },
          {
            games: {
              '0': {
                game: [
                  { game_key: '470', code: 'nfl' },
                  {
                    teams: {
                      ...Object.fromEntries(teamKeys.map((teamKey, i) => [String(i), { team: [[{ team_key: teamKey }]] }])),
                      count: teamKeys.length,
                    },
                  },
                ],
              },
              count: 1,
            },
          },
        ],
      },
      count: 1,
    },
  },
})

const realFetch = global.fetch
afterEach(() => {
  global.fetch = realFetch
  vi.restoreAllMocks()
})

function stub(opts: {
  teams: TeamSpec[]
  /** The signed-in account's guid, as `users;use_login=1` returns it. */
  accountGuid?: string
  /** What the account's own team list for this league's game returns; a number is an HTTP failure status. */
  ownTeams?: string[] | number
  /** The same list asked for across every game (the fallback form). */
  ownTeamsAllGames?: string[] | number
  /** Which response carries Yahoo's markers. Both do in the published layout. */
  markersIn?: 'both' | 'teams' | 'standings'
}) {
  const requested: string[] = []
  const unmarked = (spec: TeamSpec): TeamSpec => ({ ...spec, owned: false, currentLogin: false })
  const inTeams = (spec: TeamSpec) => (opts.markersIn === 'standings' ? unmarked(spec) : spec)
  const inStandings = (spec: TeamSpec) => (opts.markersIn === 'teams' ? unmarked(spec) : spec)
  const teamsCollection = Object.fromEntries(opts.teams.map((spec, i) => [String(i), { team: [teamMeta(inTeams(spec))] }]))
  const standings = Object.fromEntries(
    opts.teams.map((spec, i) => [
      String(i),
      {
        team: [
          teamMeta(inStandings(spec)),
          { team_points: { coverage_type: 'season', total: String(100 - i) } },
          { team_standings: { rank: i + 1, outcome_totals: { wins: String(10 - i), losses: i, ties: 0 } } },
        ],
      },
    ]),
  )
  const teamList = (answer: string[] | number | undefined) =>
    typeof answer === 'number' ? new Response('{"error":{"description":"nope"}}', { status: answer }) : ownTeams(answer ?? [])
  const bodies: Array<[RegExp, (url: string) => unknown | Response]> = [
    // Order matters: the account's own team list also ends in `/teams?`.
    [/users;use_login=1\/games;game_keys=[^/]+\/teams\?/, () => teamList(opts.ownTeams)],
    [/users;use_login=1\/games\/teams\?/, () => teamList(opts.ownTeamsAllGames)],
    [/users;use_login=1\?/, () => ({ fantasy_content: { users: { '0': { user: [{ guid: opts.accountGuid ?? HIDDEN }] }, count: 1 } } })],
    [/\/settings\?/, () => league({ settings: [{ draft_type: 'live', scoring_type: 'head', roster_positions: [{ roster_position: { position: 'QB', count: 1 } }] }] })],
    [/\/standings\?/, () => league({ standings: [{ teams: { ...standings, count: opts.teams.length } }] })],
    [/\/league\/[^/]+\/teams\?/, () => league({ teams: { ...teamsCollection, count: opts.teams.length } })],
    [/\/transactions;/, () => league({ transactions: { count: 0 } })],
    [/\/draftresults\?/, () => league({ draft_results: { count: 0 } })],
    [/\/matchups;/, () => ({ fantasy_content: { team: [teamMeta(opts.teams[0]!), { matchups: { count: 0 } }] } })],
    [/\/roster\/players\?/, (url) => rosterBody(opts.teams.find((spec) => T(spec.n) === /team\/([^/]+)\//.exec(url)![1])!)],
    [/\/league\/[^/]+\?format=json$/, () => league()],
  ]
  global.fetch = vi.fn(async (input: unknown) => {
    const url = String(input)
    requested.push(url)
    const body = bodies.find(([re]) => re.test(url))?.[1](url) ?? { fantasy_content: {} }
    return body instanceof Response ? body : new Response(JSON.stringify(body), { status: 200 })
  }) as unknown as typeof fetch
  // The account's own TEAM list, by form; the import also reads its own LEAGUE list, which is not this.
  const byGame = () => requested.filter((url) => /users;use_login=1\/games;game_keys=470\/teams\?format=json$/.test(url)).length
  const allGames = () => requested.filter((url) => /users;use_login=1\/games\/teams\?format=json$/.test(url)).length
  return {
    requested,
    askedForOwnTeams: () => requested.some((url) => /users;use_login=1\/games[^?]*\/teams\?/.test(url)),
    ownTeamRequests: () => ({ byGame: byGame(), allGames: allGames() }),
  }
}

const four = (override: (spec: TeamSpec) => Partial<TeamSpec> = () => ({})): TeamSpec[] =>
  [1, 2, 3, 4].map((n) => ({ n, ...override({ n }) }))

describe('🛑 a Yahoo league whose guids are all hidden', () => {
  it('never takes the first team for the importer (what production did)', async () => {
    // Nothing identifies the account: no marker, and no team of this league in its own list.
    stub({ teams: four(), ownTeams: ['470.l.555.t.9'] })
    vi.spyOn(console, 'warn').mockImplementation(() => {})

    const out = await fetchYahooLeagueForImport('u1', KEY)

    expect(out.viewerTeamKey).toBeNull()
    expect(out.viewerSignal).toBeNull()
    expect(out.teams).toHaveLength(4)
  })

  it('stores no guid for a hidden manager, and keeps the nickname Yahoo did share', async () => {
    stub({ teams: four(({ n }) => ({ owned: n === 3 })) })

    const out = await fetchYahooLeagueForImport('u1', KEY)

    expect(out.teams.map((team) => team.managerGuid)).toEqual([null, null, null, null])
    expect(out.teams.map((team) => team.managerName)).toEqual(['Manager 1', 'Manager 2', 'Manager 3', 'Manager 4'])
  })

  it('names a hidden manager after their team, never "--hidden--"', async () => {
    stub({ teams: four(({ n }) => ({ owned: n === 3, nickname: HIDDEN })) })

    const out = await fetchYahooLeagueForImport('u1', KEY)

    expect(out.teams.map((team) => team.managerName)).toEqual(['Team 1', 'Team 2', 'Team 3', 'Team 4'])
    expect(JSON.stringify(out.teams.map((team) => [team.managerName, team.managerGuid, team.managerId]))).not.toContain(HIDDEN)
  })

  it('takes the team Yahoo marks as owned by the signed-in account, wherever it is in the list', async () => {
    const calls = stub({ teams: four(({ n }) => ({ owned: n === 3 })) })

    const out = await fetchYahooLeagueForImport('u1', KEY)

    expect(out.viewerTeamKey).toBe(T(3))
    expect(out.viewerSignal).toBe('yahoo_marker')
    // Read from the responses the import already has: no extra request.
    expect(calls.askedForOwnTeams()).toBe(false)
  })

  it('takes the team whose manager Yahoo marks as the current login', async () => {
    stub({ teams: four(({ n }) => ({ currentLogin: n === 4 })) })

    const out = await fetchYahooLeagueForImport('u1', KEY)

    expect(out.viewerTeamKey).toBe(T(4))
    expect(out.viewerSignal).toBe('yahoo_marker')
  })

  it('reads the marker from the teams response alone, or from the standings response alone', async () => {
    for (const markersIn of ['teams', 'standings'] as const) {
      const calls = stub({ teams: four(({ n }) => ({ owned: n === 2 })), markersIn })

      const out = await fetchYahooLeagueForImport('u1', KEY)

      expect([markersIn, out.viewerTeamKey, out.viewerSignal]).toEqual([markersIn, T(2), 'yahoo_marker'])
      expect(calls.askedForOwnTeams()).toBe(false)
    }
  })

  it('with no marker, asks Yahoo for the account’s own teams and takes the one in this league', async () => {
    const calls = stub({ teams: four(), ownTeams: ['470.l.555.t.9', T(2)] })

    const out = await fetchYahooLeagueForImport('u1', KEY)

    expect(out.viewerTeamKey).toBe(T(2))
    expect(out.viewerSignal).toBe('user_team_list')
    // One request: the second form is only for when the first names no team here.
    expect(calls.ownTeamRequests()).toEqual({ byGame: 1, allGames: 0 })
  })

  it('asks the other way when the first form is refused, or names no team in this league', async () => {
    // Neither form is captured, so either could be the one Yahoo answers.
    for (const ownTeams of [400, [], ['470.l.555.t.9']] as Array<string[] | number>) {
      const calls = stub({ teams: four(), ownTeams, ownTeamsAllGames: ['461.l.9.t.1', T(2)] })

      const out = await fetchYahooLeagueForImport('u1', KEY)

      expect([out.viewerTeamKey, out.viewerSignal]).toEqual([T(2), 'user_team_list_all_games'])
      expect(calls.ownTeamRequests()).toEqual({ byGame: 1, allGames: 1 })
    }
  })

  it('does not believe a team list that names a team this league does not have', async () => {
    stub({ teams: four(), ownTeams: [T(9)], ownTeamsAllGames: [T(9)] })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

    expect((await fetchYahooLeagueForImport('u1', KEY)).viewerTeamKey).toBeNull()
    expect(warn.mock.calls.at(-1)?.[1]).toMatchObject({
      ownTeamList: { byGame: 'team_not_in_this_league_read', allGames: 'team_not_in_this_league_read' },
    })
  })

  it('says in counts why nobody was identified, so the cause can be read without a real response', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const lastLog = () => warn.mock.calls.at(-1)?.[1]

    // In none of this league's teams.
    stub({ teams: four(), ownTeams: ['470.l.555.t.9'] })
    await fetchYahooLeagueForImport('u1', KEY)
    expect(lastLog()).toEqual({
      teams: 4,
      markedTeams: 0,
      accountGuidKnown: false,
      teamsWithGuid: 0,
      ownTeamList: { byGame: 0, allGames: 0 },
    })

    // In two of them: a co-manager of two teams, or a list that is not what we think it is.
    stub({ teams: four(), ownTeams: [], ownTeamsAllGames: [T(1), T(3)] })
    await fetchYahooLeagueForImport('u1', KEY)
    expect(lastLog()).toMatchObject({ ownTeamList: { byGame: 0, allGames: 2 } })

    // Yahoo marked two teams, and neither form of the list could be read.
    stub({
      teams: four(({ n }) => ({ owned: n <= 2, guid: `GUID${n}` })),
      accountGuid: 'SOMEONE',
      ownTeams: 503,
      ownTeamsAllGames: 503,
    })
    await fetchYahooLeagueForImport('u1', KEY)
    expect(lastLog()).toEqual({
      teams: 4,
      markedTeams: 2,
      accountGuidKnown: true,
      teamsWithGuid: 4,
      ownTeamList: { byGame: 'request_failed', allGames: 'request_failed' },
    })
  })

  it('lets the account’s own team list settle it when Yahoo marks two teams', async () => {
    stub({ teams: four(({ n }) => ({ owned: n <= 2 })), ownTeams: [T(2)] })

    const out = await fetchYahooLeagueForImport('u1', KEY)

    expect([out.viewerTeamKey, out.viewerSignal]).toEqual([T(2), 'user_team_list'])
  })

  it('still imports the league when the team list cannot be read, with the viewer unknown', async () => {
    stub({ teams: four(), ownTeams: 500, ownTeamsAllGames: 500 })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

    const out = await fetchYahooLeagueForImport('u1', KEY)

    expect(out.viewerTeamKey).toBeNull()
    expect(out.teams).toHaveLength(4)
    // Says so, in counts only: no guid, no team key, no name.
    const logged = JSON.stringify(warn.mock.calls)
    expect(logged).toContain('could not be identified')
    expect(logged).not.toContain(KEY)
    expect(logged).not.toContain('Manager')
  })

  it('keeps the commissioner list honest: it is Yahoo’s flag, not the viewer', async () => {
    stub({ teams: four(({ n }) => ({ owned: n === 3, commissioner: n === 1 })) })

    const out = await fetchYahooLeagueForImport('u1', KEY)

    expect(out.viewerTeamKey).toBe(T(3))
    expect(out.commissionerTeamKeys).toEqual([T(1)])
  })
})

describe('a Yahoo league that does share guids', () => {
  it('still finds the importer by a real guid when Yahoo sends no marker', async () => {
    const calls = stub({ teams: four(({ n }) => ({ guid: `GUID${n}` })), accountGuid: 'GUID2' })

    const out = await fetchYahooLeagueForImport('u1', KEY)

    expect(out.viewerTeamKey).toBe(T(2))
    expect(out.viewerSignal).toBe('guid')
    expect(out.teams.map((team) => team.managerGuid)).toEqual(['GUID1', 'GUID2', 'GUID3', 'GUID4'])
    expect(calls.askedForOwnTeams()).toBe(false)
  })

  it('lets Yahoo’s marker overrule a guid', async () => {
    stub({ teams: four(({ n }) => ({ guid: `GUID${n}`, owned: n === 4 })), accountGuid: 'GUID2' })

    expect((await fetchYahooLeagueForImport('u1', KEY)).viewerTeamKey).toBe(T(4))
  })
})

describe('what the import stores as each Yahoo manager’s id', () => {
  it('🛑 gives every team of an all-hidden league its own manager id', async () => {
    stub({ teams: four(({ n }) => ({ owned: n === 3 })) })

    const normalized = await YahooAdapter.normalize(await fetchYahooLeagueForImport('u1', KEY))
    const ids = normalized.rosters.map((roster) => roster.source_manager_id)

    expect(ids).toEqual([T(1), T(2), T(3), T(4)])
    expect(new Set(ids).size).toBe(4)
    expect(normalized.viewer_source_team_id).toBe(T(3))
    expect(normalized.viewer_signal).toBe('yahoo_marker')
  })

  it('never uses Yahoo’s league-local manager number, which repeats in every league', async () => {
    stub({ teams: four(({ n }) => ({ owned: n === 3 })) })

    const normalized = await YahooAdapter.normalize(await fetchYahooLeagueForImport('u1', KEY))

    for (const roster of normalized.rosters) expect(['1', '2', '3', '4']).not.toContain(roster.source_manager_id)
  })

  it('keeps a real guid as the manager id', async () => {
    stub({ teams: four(({ n }) => ({ guid: n === 2 ? 'GUID2' : HIDDEN, owned: n === 3 })) })

    const normalized = await YahooAdapter.normalize(await fetchYahooLeagueForImport('u1', KEY))

    expect(normalized.rosters.map((roster) => roster.source_manager_id)).toEqual([T(1), 'GUID2', T(3), T(4)])
  })

  it('shows the manager’s nickname, or the team name when Yahoo hides it', async () => {
    stub({ teams: four(({ n }) => ({ owned: n === 3, nickname: n === 1 ? HIDDEN : `Nick ${n}` })) })

    const normalized = await YahooAdapter.normalize(await fetchYahooLeagueForImport('u1', KEY))

    expect(normalized.rosters.map((roster) => roster.owner_name)).toEqual(['Team 1', 'Nick 2', 'Nick 3', 'Nick 4'])
  })
})

describe('the activity sync attributes a move to the team that made it', () => {
  it('🛑 keys each team by itself when guids are hidden, so ten teams are not one manager', async () => {
    stub({ teams: four() })

    const activity = await fetchYahooActivityForSync('u1', KEY)

    expect(activity.teams).toEqual([1, 2, 3, 4].map((n) => ({ teamKey: T(n), managerKey: T(n) })))
  })

  it('keys a team by its manager’s real guid when Yahoo shares one', async () => {
    stub({ teams: four(({ n }) => ({ guid: `GUID${n}` })) })

    const activity = await fetchYahooActivityForSync('u1', KEY)

    expect(activity.teams.map((team) => team.managerKey)).toEqual(['GUID1', 'GUID2', 'GUID3', 'GUID4'])
  })
})
