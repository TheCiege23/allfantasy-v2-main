/**
 * One season roster per team, each under its own team. The states below are the ones measured read-only
 * on production on 2026-12-23; `seasonRosterPlan.ts` has the account.
 */
import { describe, expect, it } from 'vitest'
import {
  planSeasonRosterCompletion,
  seasonRosterOwnerKeys,
  type SeasonPlanLeagueRoster,
  type SeasonPlanSeasonRoster,
  type SeasonPlanTeam,
} from '@/lib/league-runtime/seasonRosterPlan'

const team = (n: number, over: Partial<SeasonPlanTeam> = {}): SeasonPlanTeam => ({
  id: `team-${n}`,
  externalId: `470.l.77.t.${n}`,
  teamName: `Team ${n}`,
  ownerName: `Owner ${n}`,
  platformUserId: `470.l.77.t.${n}`,
  claimedByUserId: null,
  ...over,
})
const teams = (count: number, over: (n: number) => Partial<SeasonPlanTeam> = () => ({})) =>
  Array.from({ length: count }, (_, i) => team(i + 1, over(i + 1)))
const rosterOf = (t: SeasonPlanTeam, over: Partial<SeasonPlanLeagueRoster> = {}): SeasonPlanLeagueRoster => ({
  id: `roster-${t.id}`,
  platformUserId: t.platformUserId,
  sourceTeamId: t.externalId,
  redraftRosterId: null,
  ...over,
})
const row = (over: Partial<SeasonPlanSeasonRoster> & { id: string; ownerId: string }): SeasonPlanSeasonRoster => ({
  teamName: null,
  ownerName: null,
  ...over,
})

describe('a season that was created for one team out of ten', () => {
  const league = teams(10)

  it('🛑 the row that exists goes to the team its roster names, and the other nine get their own', () => {
    // Production: keyed to the hidden placeholder, LABELLED as team 1, and linked to team 4's roster.
    const plan = planSeasonRosterCompletion({
      teams: league,
      leagueRosters: league.map((t) => rosterOf(t, t.id === 'team-4' ? { redraftRosterId: 'only' } : {})),
      seasonRosters: [row({ id: 'only', ownerId: '--hidden--', teamName: 'Team 1', ownerName: 'Owner 1' })],
    })
    expect(plan.adopt).toEqual([{ seasonRosterId: 'only', teamId: 'team-4', ownerId: '470.l.77.t.4' }])
    expect(plan.create.map((c) => c.teamId)).toEqual(league.map((t) => t.id).filter((id) => id !== 'team-4'))
    expect(plan.create.find((c) => c.teamId === 'team-1')).toEqual({ teamId: 'team-1', ownerId: '470.l.77.t.1' })
    expect(plan.unresolved).toBe(0)
  })

  it('with no link yet, its team name says whose it is', () => {
    const plan = planSeasonRosterCompletion({
      teams: league,
      leagueRosters: league.map((t) => rosterOf(t)),
      seasonRosters: [row({ id: 'only', ownerId: '--hidden--', teamName: ' team  7 ' })],
    })
    expect(plan.adopt).toEqual([{ seasonRosterId: 'only', teamId: 'team-7', ownerId: '470.l.77.t.7' }])
    expect(plan.create).toHaveLength(9)
    expect(plan.create.some((c) => c.teamId === 'team-7')).toBe(false)
  })

  it('while every team still carries the placeholder: labelled right, and no two rows share a key', () => {
    const hidden = teams(10, () => ({ platformUserId: '--hidden--' }))
    const plan = planSeasonRosterCompletion({
      teams: hidden,
      leagueRosters: hidden.map((t) =>
        rosterOf(t, { platformUserId: `import:yahoo:${t.externalId}`, ...(t.id === 'team-4' ? { redraftRosterId: 'only' } : {}) }),
      ),
      seasonRosters: [row({ id: 'only', ownerId: '--hidden--', teamName: 'Team 1' })],
    })
    // The key stays: this team does answer to it. The label was another team's.
    expect(plan.adopt).toEqual([{ seasonRosterId: 'only', teamId: 'team-4', ownerId: '--hidden--' }])
    expect(plan.create.map((c) => c.ownerId)).toEqual(hidden.map((t) => t.id).filter((id) => id !== 'team-4'))
  })
})

describe('one manager running two teams (ESPN, production)', () => {
  const league = teams(10, (n) => ({ platformUserId: n === 9 || n === 10 ? 'swid-shared' : `swid-${n}` }))
  const rows = league
    .filter((t) => t.id !== 'team-10')
    .map((t) => row({ id: `season-${t.id}`, ownerId: t.platformUserId!, teamName: t.teamName }))

  it('🛑 only the second team is added, under its own key, and nobody else is touched', () => {
    const plan = planSeasonRosterCompletion({
      teams: league,
      leagueRosters: league.map((t) => rosterOf(t, { redraftRosterId: t.id === 'team-10' ? null : `season-${t.id}` })),
      seasonRosters: rows,
    })
    expect(plan).toEqual({ adopt: [], create: [{ teamId: 'team-10', ownerId: 'team-10' }], unresolved: 0 })
  })

  it("🛑 the row linked to one of them but labelled as the other is given its own team's name back", () => {
    // Exactly what production held: the insert that won was team 10's, the link went to team 9's roster.
    const plan = planSeasonRosterCompletion({
      teams: league,
      leagueRosters: league.map((t) => rosterOf(t, { redraftRosterId: t.id === 'team-10' ? null : `season-${t.id}` })),
      seasonRosters: rows.map((r) => (r.id === 'season-team-9' ? { ...r, teamName: 'Team 10' } : r)),
    })
    expect(plan).toEqual({
      adopt: [{ seasonRosterId: 'season-team-9', teamId: 'team-9', ownerId: 'swid-shared' }],
      create: [{ teamId: 'team-10', ownerId: 'team-10' }],
      unresolved: 0,
    })
  })

  it('a shared id never decides which of the two teams an unlinked row belongs to', () => {
    // Unlinked, and labelled with neither team's name.
    const plan = planSeasonRosterCompletion({
      teams: league,
      leagueRosters: league.map((t) =>
        rosterOf(t, { redraftRosterId: t.id === 'team-9' || t.id === 'team-10' ? null : `season-${t.id}` }),
      ),
      seasonRosters: rows.map((r) => (r.id === 'season-team-9' ? { ...r, teamName: 'An older name' } : r)),
    })
    expect(plan).toEqual({ adopt: [], create: [], unresolved: 2 })
  })
})

describe('teams re-created under new ids', () => {
  it('🛑 ten stranded rows go back to their ten teams by name, and none is added', () => {
    const league = teams(10)
    const plan = planSeasonRosterCompletion({
      teams: league,
      leagueRosters: league.map((t) => rosterOf(t)),
      seasonRosters: league.map((t) => row({ id: `old-${t.id}`, ownerId: `deleted-${t.id}`, teamName: t.teamName })),
    })
    expect(plan.create).toEqual([])
    expect(plan.adopt).toEqual(
      league.map((t) => ({ seasonRosterId: `old-${t.id}`, teamId: t.id, ownerId: t.platformUserId })),
    )
  })

  it('the owner name places a row whose team was renamed', () => {
    const league = teams(2)
    const plan = planSeasonRosterCompletion({
      teams: league,
      leagueRosters: [],
      seasonRosters: [
        row({ id: 'a', ownerId: 'gone-1', teamName: 'Team 1' }),
        row({ id: 'b', ownerId: 'gone-2', teamName: 'Before the rename', ownerName: 'owner 2' }),
      ],
    })
    expect(plan.adopt.map((a) => [a.seasonRosterId, a.teamId])).toEqual([['a', 'team-1'], ['b', 'team-2']])
  })

  it('a name two teams share, or two rows share, places nothing', () => {
    const league = teams(2, () => ({ teamName: 'Same', ownerName: 'Same' }))
    const plan = planSeasonRosterCompletion({
      teams: league,
      leagueRosters: [],
      seasonRosters: [row({ id: 'a', ownerId: 'gone', teamName: 'Same', ownerName: 'Same' })],
    })
    expect(plan).toEqual({ adopt: [], create: [], unresolved: 2 })
  })
})

describe('what it leaves alone', () => {
  it('a season that is already right plans nothing', () => {
    const league = teams(3, (n) => (n === 2 ? { claimedByUserId: 'af-user' } : {}))
    const plan = planSeasonRosterCompletion({
      teams: league,
      leagueRosters: league.map((t) =>
        rosterOf(t, { redraftRosterId: `s-${t.id}`, ...(t.claimedByUserId ? { platformUserId: t.claimedByUserId } : {}) }),
      ),
      seasonRosters: [
        row({ id: 's-team-1', ownerId: '470.l.77.t.1', teamName: 'Team 1' }),
        // Keyed to the account that claimed it, and to the team's own row: both are this team's keys.
        row({ id: 's-team-2', ownerId: 'af-user', teamName: 'Team 2' }),
        row({ id: 's-team-3', ownerId: 'team-3', teamName: 'A name since changed' }),
      ],
    })
    expect(plan).toEqual({ adopt: [], create: [], unresolved: 0 })
  })

  it('🛑 a leftover row nobody can place stops anything being added beside it', () => {
    const league = teams(3)
    const plan = planSeasonRosterCompletion({
      teams: league,
      leagueRosters: league.map((t) => rosterOf(t)),
      seasonRosters: [
        row({ id: 'one', ownerId: '470.l.77.t.1', teamName: 'Team 1' }),
        row({ id: 'mystery', ownerId: 'someone-gone', teamName: 'Nobody here' }),
      ],
    })
    expect(plan).toEqual({ adopt: [], create: [], unresolved: 2 })
  })

  it("a row linked to a team that is no longer current is that team's history, not a spare", () => {
    const league = teams(2)
    const plan = planSeasonRosterCompletion({
      teams: league,
      leagueRosters: [
        ...league.map((t) => rosterOf(t)),
        { id: 'left', platformUserId: 'x', sourceTeamId: '470.l.77.t.99', redraftRosterId: 'history' },
      ],
      // Labelled like team 2: a name must not outrank the link it already has.
      seasonRosters: [
        row({ id: 'one', ownerId: '470.l.77.t.1', teamName: 'Team 1' }),
        row({ id: 'history', ownerId: 'x', teamName: 'Team 2' }),
      ],
    })
    expect(plan).toEqual({ adopt: [], create: [{ teamId: 'team-2', ownerId: '470.l.77.t.2' }], unresolved: 0 })
  })

  it("a second row under a team's own key is a duplicate of it, never handed to another team", () => {
    const league = teams(2)
    const plan = planSeasonRosterCompletion({
      teams: league,
      leagueRosters: league.map((t) => rosterOf(t, t.id === 'team-1' ? { redraftRosterId: 'linked' } : {})),
      seasonRosters: [
        row({ id: 'linked', ownerId: '470.l.77.t.1', teamName: 'Team 1' }),
        row({ id: 'dup', ownerId: 'team-1', teamName: 'Team 2' }),
      ],
    })
    expect(plan).toEqual({ adopt: [], create: [{ teamId: 'team-2', ownerId: '470.l.77.t.2' }], unresolved: 0 })
  })

  it("🛑 when that duplicate holds the team's key, the row it is linked to is not given the same one", () => {
    // Two rows for team 1: the linked one answers to somebody who left. A season holds a key once.
    const plan = planSeasonRosterCompletion({
      teams: teams(1),
      leagueRosters: [rosterOf(team(1), { redraftRosterId: 'linked' })],
      seasonRosters: [row({ id: 'linked', ownerId: 'gone' }), row({ id: 'duplicate', ownerId: '470.l.77.t.1' })],
    })
    expect(plan).toEqual({ adopt: [{ seasonRosterId: 'linked', teamId: 'team-1', ownerId: 'team-1' }], create: [], unresolved: 0 })
  })

  it('a key that belongs to another current team is not taken off the row', () => {
    // Two managers swapped teams; each row still answers to somebody who is here.
    const league = [team(1, { platformUserId: 'mgr-b' }), team(2, { platformUserId: 'mgr-a' })]
    const plan = planSeasonRosterCompletion({
      teams: league,
      leagueRosters: league.map((t) => rosterOf(t, { redraftRosterId: `s-${t.id}` })),
      seasonRosters: [
        row({ id: 's-team-1', ownerId: 'mgr-a', teamName: 'Team 1' }),
        row({ id: 's-team-2', ownerId: 'mgr-b', teamName: 'Team 2' }),
      ],
    })
    expect(plan.adopt).toEqual([])
  })
})

describe('the key a new season roster is stored under', () => {
  it("the manager's own id, where only one team has it", () => {
    const league = teams(2)
    expect([...seasonRosterOwnerKeys({ allTeams: league, teams: league }).values()]).toEqual([
      '470.l.77.t.1',
      '470.l.77.t.2',
    ])
  })

  it('a managerless team is keyed by its own row', () => {
    const league = [team(1, { platformUserId: null }), team(2, { platformUserId: '  ' })]
    expect([...seasonRosterOwnerKeys({ allTeams: league, teams: league }).values()]).toEqual(['team-1', 'team-2'])
  })

  it("🛑 an id several teams share is nobody's key: each of them is keyed by its own row", () => {
    const league = teams(3, (n) => (n < 3 ? { platformUserId: 'shared' } : {}))
    const keys = seasonRosterOwnerKeys({ allTeams: league, teams: league })
    expect(Object.fromEntries(keys)).toEqual({ 'team-1': 'team-1', 'team-2': 'team-2', 'team-3': '470.l.77.t.3' })
  })

  it('a shared id is seen even when only one of its teams needs a key', () => {
    const league = teams(2, () => ({ platformUserId: 'shared' }))
    expect(seasonRosterOwnerKeys({ allTeams: league, teams: [league[1]!] }).get('team-2')).toBe('team-2')
  })

  it('an id another season roster already holds is not used twice', () => {
    const league = teams(1)
    const keys = seasonRosterOwnerKeys({ allTeams: league, teams: league, taken: new Set(['470.l.77.t.1']) })
    expect(keys.get('team-1')).toBe('team-1')
  })
})
