/**
 * @vitest-environment node
 *
 * Yahoo writes `--hidden--` in place of every guid it does not share with this app. The importer
 * stored that one string as ten managers' id, and its own. These are the rules that stop it being
 * read as an identity again, and the planner that hands back the teams it claimed.
 */
import { describe, expect, it } from 'vitest'
import {
  YAHOO_HIDDEN_VALUE,
  YAHOO_TEAM_LIST_NODE_LIMIT,
  isYahooHiddenValue,
  isYahooTeamOwnedByCurrentLogin,
  realYahooValue,
  resolveYahooViewerTeam,
  yahooManagerKey,
  yahooOwnTeamKeyInLeague,
  yahooOwnTeamKeysInLeague,
} from '@/lib/league-import/yahoo/yahooManagerIdentity'
import { planYahooClaimRepair } from '@/lib/league-import/yahoo/yahooClaimRepair'

const LEAGUE = '470.l.1361311'
const T = (n: number) => `${LEAGUE}.t.${n}`
const KEYS = [1, 2, 3, 4].map(T)

describe('Yahoo’s hidden placeholder is never an identity', () => {
  it('is recognised whatever its case or padding', () => {
    for (const value of ['--hidden--', ' --hidden-- ', '--HIDDEN--', '--Hidden--\n']) {
      expect(isYahooHiddenValue(value)).toBe(true)
      expect(realYahooValue(value)).toBeNull()
    }
    expect(YAHOO_HIDDEN_VALUE).toBe('--hidden--')
  })

  it('keeps a real value, trimmed, and drops everything that is not one', () => {
    expect(realYahooValue('  ABC123XYZ ')).toBe('ABC123XYZ')
    expect(isYahooHiddenValue('ABC123XYZ')).toBe(false)
    for (const value of ['', '   ', null, undefined, 7, {}, []]) expect(realYahooValue(value)).toBeNull()
  })

  it('keys a manager by a real guid, and by the TEAM when the guid is hidden or missing', () => {
    expect(yahooManagerKey({ teamKey: T(3), managerGuid: 'REALGUID' })).toBe('REALGUID')
    expect(yahooManagerKey({ teamKey: T(3), managerGuid: '--hidden--' })).toBe(T(3))
    expect(yahooManagerKey({ teamKey: T(3), managerGuid: null })).toBe(T(3))
    expect(yahooManagerKey({ teamKey: T(3) })).toBe(T(3))
  })

  it('gives every team of an all-hidden league its own key', () => {
    const keys = KEYS.map((teamKey) => yahooManagerKey({ teamKey, managerGuid: '--hidden--' }))
    expect(new Set(keys).size).toBe(KEYS.length)
  })
})

describe('Yahoo’s own marker for the signed-in account’s team', () => {
  it('reads the team flag in every spelling Yahoo uses for true', () => {
    for (const flag of ['1', 1, true, 'true']) {
      expect(isYahooTeamOwnedByCurrentLogin({ is_owned_by_current_login: flag }, [])).toBe(true)
    }
  })

  it('reads the flag on any of the team’s managers', () => {
    expect(isYahooTeamOwnedByCurrentLogin({}, [{ manager_id: '1' }, { manager_id: '2', is_current_login: '1' }])).toBe(true)
  })

  it('is false when Yahoo says no or says nothing', () => {
    for (const flag of ['0', 0, false, '', null, undefined]) {
      expect(isYahooTeamOwnedByCurrentLogin({ is_owned_by_current_login: flag }, [{ is_current_login: flag }])).toBe(false)
    }
    expect(isYahooTeamOwnedByCurrentLogin({}, [])).toBe(false)
  })
})

describe('which team is the signed-in account’s', () => {
  const noGuids = new Map(KEYS.map((key) => [key, null] as const))

  it('🛑 never matches a hidden account guid against hidden team guids (the production failure)', () => {
    // Exactly what Yahoo returned: the account's guid hidden, and every team's guid hidden.
    const hidden = new Map(KEYS.map((key) => [key, '--hidden--'] as const))
    expect(
      resolveYahooViewerTeam({ teamKeys: KEYS, markedTeamKeys: new Set(), loggedInGuid: '--hidden--', guidByTeamKey: hidden }),
    ).toBeNull()
  })

  it('takes the one team Yahoo marked, wherever it sits in the list', () => {
    expect(
      resolveYahooViewerTeam({ teamKeys: KEYS, markedTeamKeys: new Set([T(3)]), loggedInGuid: null, guidByTeamKey: noGuids }),
    ).toEqual({ teamKey: T(3), signal: 'yahoo_marker' })
  })

  it('prefers Yahoo’s marker to a guid that points somewhere else', () => {
    const guids = new Map([[T(1), 'ME'], [T(2), 'B'], [T(3), 'C'], [T(4), 'D']])
    expect(
      resolveYahooViewerTeam({ teamKeys: KEYS, markedTeamKeys: new Set([T(3)]), loggedInGuid: 'ME', guidByTeamKey: guids }),
    ).toEqual({ teamKey: T(3), signal: 'yahoo_marker' })
  })

  it('refuses to choose when Yahoo marks more than one team, even if a guid would pick one', () => {
    const guids = new Map([[T(1), 'ME'], [T(2), 'B'], [T(3), 'C'], [T(4), 'D']])
    expect(
      resolveYahooViewerTeam({ teamKeys: KEYS, markedTeamKeys: new Set([T(2), T(3)]), loggedInGuid: 'ME', guidByTeamKey: guids }),
    ).toBeNull()
  })

  it('ignores a marker on a team that is not in this league’s list', () => {
    expect(
      resolveYahooViewerTeam({ teamKeys: KEYS, markedTeamKeys: new Set(['470.l.999.t.1']), loggedInGuid: null, guidByTeamKey: noGuids }),
    ).toBeNull()
  })

  it('falls back to a real guid when it names exactly one team', () => {
    const guids = new Map([[T(1), 'A'], [T(2), 'ME'], [T(3), '--hidden--'], [T(4), null]])
    expect(
      resolveYahooViewerTeam({ teamKeys: KEYS, markedTeamKeys: new Set(), loggedInGuid: ' ME ', guidByTeamKey: guids }),
    ).toEqual({ teamKey: T(2), signal: 'guid' })
  })

  it('refuses a guid that names two teams, or none', () => {
    const two = new Map([[T(1), 'ME'], [T(2), 'ME'], [T(3), 'C'], [T(4), 'D']])
    expect(resolveYahooViewerTeam({ teamKeys: KEYS, markedTeamKeys: new Set(), loggedInGuid: 'ME', guidByTeamKey: two })).toBeNull()
    const none = new Map([[T(1), 'A'], [T(2), 'B'], [T(3), 'C'], [T(4), 'D']])
    expect(resolveYahooViewerTeam({ teamKeys: KEYS, markedTeamKeys: new Set(), loggedInGuid: 'ME', guidByTeamKey: none })).toBeNull()
    expect(resolveYahooViewerTeam({ teamKeys: KEYS, markedTeamKeys: new Set(), loggedInGuid: null, guidByTeamKey: none })).toBeNull()
  })
})

describe('the account’s own team list', () => {
  // The nesting two published clients read (`users` > `user` > `games` > `game` > `teams` > `team`).
  const ownTeams = (teamKeys: string[]) => ({
    fantasy_content: {
      users: {
        '0': {
          user: [
            { guid: '--hidden--' },
            {
              games: {
                '0': {
                  game: [
                    { game_key: '470', code: 'nfl' },
                    {
                      teams: {
                        ...Object.fromEntries(
                          teamKeys.map((teamKey, i) => [String(i), { team: [[{ team_key: teamKey }, { name: `Team ${i}` }, null]] }]),
                        ),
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

  it('finds the one team this account holds in the league, among its other leagues', () => {
    expect(yahooOwnTeamKeyInLeague(ownTeams(['470.l.555.t.9', T(4), '470.l.777.t.2']), LEAGUE)).toBe(T(4))
  })

  it('is not fooled by a league whose id merely starts the same', () => {
    // `470.l.136` is a different league from `470.l.1361311`; only the `.t.` boundary tells them apart.
    expect(yahooOwnTeamKeyInLeague(ownTeams([T(4)]), '470.l.136')).toBeNull()
    expect(yahooOwnTeamKeyInLeague(ownTeams(['470.l.136.t.4']), LEAGUE)).toBeNull()
  })

  it('answers nothing when the account has no team in the league, or two', () => {
    expect(yahooOwnTeamKeyInLeague(ownTeams(['470.l.555.t.9']), LEAGUE)).toBeNull()
    expect(yahooOwnTeamKeyInLeague(ownTeams([T(2), T(4)]), LEAGUE)).toBeNull()
    expect(yahooOwnTeamKeyInLeague(ownTeams([]), LEAGUE)).toBeNull()
  })

  it('lists every one of the account’s teams in the league, for the count that goes in the log', () => {
    expect(yahooOwnTeamKeysInLeague(ownTeams(['470.l.555.t.9', T(2), T(4)]), LEAGUE).sort()).toEqual([T(2), T(4)])
    expect(yahooOwnTeamKeysInLeague(ownTeams(['470.l.555.t.9']), LEAGUE)).toEqual([])
  })

  it('counts the same team once however many times Yahoo repeats it', () => {
    expect(yahooOwnTeamKeyInLeague({ a: { team_key: T(4) }, b: [{ team_key: T(4) }] }, LEAGUE)).toBe(T(4))
  })

  it('finds a team at the far end of a very long Yahoo history, and still stops at a limit', () => {
    // The walk takes the LAST item first, so the first one is only reached after all the rest.
    const history = (length: number) => [{ team_key: T(4) }, ...Array.from({ length }, (_, i) => ({ team_key: `461.l.${i}.t.1` }))]
    expect(yahooOwnTeamKeysInLeague(history(60_000), LEAGUE)).toEqual([T(4)])
    expect(yahooOwnTeamKeysInLeague(history(YAHOO_TEAM_LIST_NODE_LIMIT + 1), LEAGUE)).toEqual([])
  })

  it('survives a body that is not a league list at all', () => {
    for (const body of [null, undefined, 'nope', 42, [], {}, { team_key: 7 }]) {
      expect(yahooOwnTeamKeyInLeague(body, LEAGUE)).toBeNull()
    }
  })
})

describe('handing back the teams a Yahoo import claimed for the wrong account', () => {
  const ME = 'af-user-me'
  const OTHER = 'af-user-other'
  const allMine = [1, 2, 3, 4].map((n) => ({ externalId: T(n), claimedByUserId: ME as string | null }))
  const base = { viewerUserId: ME, viewerTeamId: T(3), willClaimViewerTeam: false }

  it('🛑 releases every team but the one Yahoo says is theirs (the production state)', () => {
    expect(planYahooClaimRepair({ ...base, teams: allMine })).toEqual([T(1), T(2), T(4)])
  })

  it('does nothing in a league whose claims are already right', () => {
    const teams = [1, 2, 3, 4].map((n) => ({ externalId: T(n), claimedByUserId: n === 3 ? ME : null }))
    expect(planYahooClaimRepair({ ...base, teams })).toEqual([])
  })

  it('never touches another account’s claim', () => {
    const teams = [
      { externalId: T(1), claimedByUserId: ME },
      { externalId: T(2), claimedByUserId: OTHER },
      { externalId: T(3), claimedByUserId: ME },
      { externalId: T(4), claimedByUserId: null },
    ]
    expect(planYahooClaimRepair({ ...base, teams })).toEqual([T(1)])
  })

  it('releases nothing when it does not know whose read this was, or which team is theirs', () => {
    expect(planYahooClaimRepair({ ...base, viewerUserId: null, teams: allMine })).toEqual([])
    expect(planYahooClaimRepair({ ...base, viewerUserId: '  ', teams: allMine })).toEqual([])
    expect(planYahooClaimRepair({ ...base, viewerTeamId: null, teams: allMine })).toEqual([])
    expect(planYahooClaimRepair({ ...base, viewerTeamId: '', teams: allMine })).toEqual([])
  })

  it('releases nothing when the team Yahoo named is not one of this league’s stored teams', () => {
    expect(planYahooClaimRepair({ ...base, viewerTeamId: '470.l.999.t.3', teams: allMine })).toEqual([])
  })

  it('releases nothing when the account would be left with no team at all', () => {
    // They hold a wrong team and NOT the one Yahoo named, and this pass will not give it to them.
    const teams = [
      { externalId: T(1), claimedByUserId: ME },
      { externalId: T(3), claimedByUserId: null },
    ]
    expect(planYahooClaimRepair({ ...base, teams })).toEqual([])
  })

  it('releases the wrong team when this same pass is claiming the right one', () => {
    const teams = [
      { externalId: T(1), claimedByUserId: ME },
      { externalId: T(3), claimedByUserId: null },
    ]
    expect(planYahooClaimRepair({ ...base, willClaimViewerTeam: true, teams })).toEqual([T(1)])
  })

  it('releases nothing when someone else holds the team Yahoo named', () => {
    const teams = [
      { externalId: T(1), claimedByUserId: ME },
      { externalId: T(3), claimedByUserId: OTHER },
    ]
    expect(planYahooClaimRepair({ ...base, willClaimViewerTeam: true, teams })).toEqual([])
  })

  it('keeps a team the account claimed on purpose', () => {
    expect(planYahooClaimRepair({ ...base, teams: allMine, protectedTeamIds: new Set([T(2)]) })).toEqual([T(1), T(4)])
  })
})
