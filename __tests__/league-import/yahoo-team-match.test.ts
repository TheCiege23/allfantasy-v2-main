import { describe, expect, it } from 'vitest'
import { matchYahooTeams, pastedTeamsAreThisLeague, type YahooTeamLabel } from '@/lib/league-import/yahoo/yahooTeamMatch'

const P = (n: number) => `nfl.l.5.t.${n}`
const Y = (n: number) => `470.l.5.t.${n}`
const team = (key: string, teamName: string | null, more: Partial<YahooTeamLabel> = {}): YahooTeamLabel => ({ key, teamName, ...more })
const roster = (from: number, count = 15) => Array.from({ length: count }, (_, i) => `sleeper:${from + i}`)
const pairsOf = (args: Parameters<typeof matchYahooTeams>[0]) =>
  Object.fromEntries(matchYahooTeams(args).pairs.map((p) => [p.stored, `${p.incoming} by ${p.by}`]))

describe('which pasted team is which Yahoo team', () => {
  it('🛑 goes by the name, never by the number: a paste numbers teams by their place in the table', () => {
    const { pairs, unmatchedStored, unmatchedIncoming } = matchYahooTeams({
      stored: [team(P(1), 'Blitz Kids'), team(P(2), 'Alpha Dogs'), team(P(3), 'Cleat Wave')],
      incoming: [team(Y(1), 'Alpha Dogs'), team(Y(2), 'Blitz Kids'), team(Y(3), 'Cleat Wave')],
    })
    expect(pairs).toEqual([
      { stored: P(1), incoming: Y(2), by: 'name' },
      { stored: P(2), incoming: Y(1), by: 'name' },
      { stored: P(3), incoming: Y(3), by: 'name' },
    ])
    expect([unmatchedStored, unmatchedIncoming]).toEqual([[], []])
  })

  it('ignores what copying a page changes: case, spacing, accents, punctuation, character width', () => {
    expect(
      pairsOf({
        stored: [team(P(1), 'josé’s  Jets!'), team(P(2), 'ＡＢＣ United'), team(P(3), 'Чемпионы')],
        incoming: [team(Y(1), 'ЧЕМПИОНЫ'), team(Y(2), "Jose's Jets"), team(Y(3), 'ABC United')],
      }),
    ).toEqual({ [P(1)]: `${Y(2)} by name`, [P(2)]: `${Y(3)} by name`, [P(3)]: `${Y(1)} by name` })
  })

  it('pairs a name made only of emoji, and tells two of them apart', () => {
    expect(
      pairsOf({
        stored: [team(P(1), '🔥🔥🔥'), team(P(2), '🏈'), team(P(3), 'Cleat Wave')],
        incoming: [team(Y(1), '🏈'), team(Y(2), 'Cleat Wave'), team(Y(3), '🔥🔥🔥')],
      }),
    ).toEqual({ [P(1)]: `${Y(3)} by name`, [P(2)]: `${Y(1)} by name`, [P(3)]: `${Y(2)} by name` })
  })

  it('two teams with one name are told apart by who is on them', () => {
    const stored = [team(P(1), 'Team', { playerIds: roster(1) }), team(P(2), 'Team', { playerIds: roster(100) }), team(P(3), 'Other')]
    const incoming = [team(Y(1), 'Team', { playerIds: roster(100) }), team(Y(2), 'Team', { playerIds: roster(1) }), team(Y(3), 'Other')]
    expect(pairsOf({ stored, incoming })).toEqual({ [P(1)]: `${Y(2)} by roster`, [P(2)]: `${Y(1)} by roster`, [P(3)]: `${Y(3)} by name` })
  })
})

describe('a team renamed since the paste', () => {
  it('is known by its players, through a few weeks of waivers and trades', () => {
    const kept = [...roster(1, 6), ...roster(900, 9)]
    expect(
      pairsOf({
        stored: [team(P(1), 'Old Name', { playerIds: roster(1) }), team(P(2), 'Gone Quiet', { playerIds: roster(100) })],
        incoming: [team(Y(1), 'Something Else', { playerIds: roster(100) }), team(Y(2), 'New Name', { playerIds: kept })],
      }),
    ).toEqual({ [P(1)]: `${Y(2)} by roster`, [P(2)]: `${Y(1)} by roster` })
  })

  it('🛑 but not by a handful of shared players, or by two equally good candidates', () => {
    const args = (shared: number, size = 15) => ({
      stored: [team(P(1), 'Old Name', { playerIds: roster(1, size) }), team(P(2), 'Left')],
      incoming: [team(Y(1), 'New Name', { playerIds: [...roster(1, shared), ...roster(900, size - shared)] }), team(Y(2), 'Behind'), team(Y(3), 'More')],
    })
    expect(pairsOf(args(5))).toEqual({}) // a third of the team
    expect(pairsOf(args(6))).toEqual({ [P(1)]: `${Y(1)} by roster` })
    expect(pairsOf(args(3, 5))).toEqual({}) // most of a tiny roster, but only three players
    expect(pairsOf(args(4, 5))).toEqual({ [P(1)]: `${Y(1)} by roster` })

    const tie = [...roster(1, 5), ...roster(100, 5)]
    expect(
      pairsOf({
        stored: [team(P(1), 'Old Name', { playerIds: tie }), team(P(2), 'Left')],
        incoming: [team(Y(1), 'A', { playerIds: roster(1, 5) }), team(Y(2), 'B', { playerIds: roster(100, 5) }), team(Y(3), 'C')],
      }),
    ).toEqual({})
  })

  it('🛑 a team that took players from two others is the one it shares most with, and the other stays unpaired', () => {
    const stored = [team(P(1), 'One', { playerIds: roster(1) }), team(P(2), 'Two', { playerIds: roster(100) }), team(P(3), 'Three')]
    const incoming = [team(Y(1), 'Mixed', { playerIds: [...roster(1, 4), ...roster(100, 6)] }), team(Y(2), 'Other'), team(Y(3), 'Another')]
    expect(pairsOf({ stored, incoming })).toEqual({ [P(2)]: `${Y(1)} by roster` })
  })

  it('is known by the person who holds it on both sides, and that beats a name that only looks close', () => {
    const args = {
      stored: [team(P(1), 'Short'), team(P(2), 'Left'), team(P(3), 'Over')],
      incoming: [team(Y(1), 'Short Circuit'), team(Y(2), 'Brand New'), team(Y(3), 'There')],
    }
    expect(pairsOf(args)).toEqual({ [P(1)]: `${Y(1)} by extension` })
    expect(pairsOf({ ...args, samePerson: { stored: P(1), incoming: Y(2) } })).toEqual({ [P(1)]: `${Y(2)} by person` })
  })

  it("does not let that person's team be taken twice when its name already settled it", () => {
    expect(
      pairsOf({
        stored: [team(P(1), 'Alpha Dogs'), team(P(2), 'Left'), team(P(3), 'Over')],
        incoming: [team(Y(1), 'Alpha Dogs'), team(Y(2), 'New'), team(Y(3), 'Names')],
        samePerson: { stored: P(1), incoming: Y(2) },
      }),
    ).toEqual({ [P(1)]: `${Y(1)} by name` })
  })
})

describe('names a copied page cuts short', () => {
  it("one name continuing the other, at a word: Yahoo's own names end in the manager's first name", () => {
    expect(
      pairsOf({
        stored: [team(P(1), '4th & Short'), team(P(2), 'Dog'), team(P(3), 'Left')],
        incoming: [team(Y(1), '4th & Short Darren'), team(Y(2), 'Doghouse'), team(Y(3), 'Behind')],
      }),
    ).toEqual({ [P(1)]: `${Y(1)} by extension` })
  })

  it('but not when it could be either of two', () => {
    expect(
      pairsOf({
        stored: [team(P(1), 'Short'), team(P(2), 'Left')],
        incoming: [team(Y(1), 'Short Darren'), team(Y(2), 'Short Bill'), team(Y(3), 'Other')],
      }),
    ).toEqual({})
  })
})

describe('the last resorts', () => {
  it("the manager's name, only where Yahoo shows a real one", () => {
    const args = (owner: string) => ({
      stored: [team(P(1), 'One', { ownerName: owner }), team(P(2), 'Two', { ownerName: owner === 'Darren' ? 'Bill' : owner })],
      incoming: [team(Y(1), 'Uno', { ownerName: owner === 'Darren' ? 'Bill' : owner }), team(Y(2), 'Dos', { ownerName: owner }), team(Y(3), 'Tres')],
    })
    expect(pairsOf(args('Darren'))).toEqual({ [P(1)]: `${Y(2)} by owner`, [P(2)]: `${Y(1)} by owner` })
    expect(pairsOf(args('--hidden--'))).toEqual({})
    // One hidden manager on each side is not one person, and a team name filled in for the owner is no owner.
    const one = (ownerName: string, incomingOwner = ownerName) => ({
      stored: [team(P(1), 'One', { ownerName }), team(P(2), 'Two')],
      incoming: [team(Y(1), 'Uno', { ownerName: incomingOwner }), team(Y(2), 'Dos'), team(Y(3), 'Tres')],
    })
    expect(pairsOf(one('--hidden--'))).toEqual({})
    expect(pairsOf({ stored: [team(P(1), 'One', { ownerName: 'One' }), team(P(2), 'Two')], incoming: [team(Y(1), 'Uno', { ownerName: 'One' }), team(Y(2), 'Dos'), team(Y(3), 'Tres')] })).toEqual({})
  })

  it('one team left on each side, which a league that gained or lost a team never has', () => {
    const stored = [team(P(1), 'Alpha Dogs'), team(P(2), 'Old Name')]
    expect(pairsOf({ stored, incoming: [team(Y(1), 'Alpha Dogs'), team(Y(2), 'New Name')] })).toEqual({
      [P(1)]: `${Y(1)} by name`, [P(2)]: `${Y(2)} by last_left`,
    })
    const extra = matchYahooTeams({ stored, incoming: [team(Y(1), 'Alpha Dogs'), team(Y(2), 'New Name'), team(Y(3), 'Expansion')] })
    expect(extra).toMatchObject({ unmatchedStored: [P(2)], unmatchedIncoming: [Y(2), Y(3)] })
    // Two left on each side could be either way round.
    expect(pairsOf({ stored: [team(P(1), 'A'), team(P(2), 'B')], incoming: [team(Y(1), 'C'), team(Y(2), 'D')] })).toEqual({})
  })
})

describe('is this paste the league its number says it is?', () => {
  const league = (names: string[], key: (n: number) => string) => names.map((name, i) => team(key(i + 1), name))
  const YAHOO = league(['A', 'B', 'C', 'D'], Y)
  const judge = (names: string[], more: Partial<YahooTeamLabel>[] = []) =>
    pastedTeamsAreThisLeague(matchYahooTeams({ stored: league(names, P).map((t, i) => ({ ...t, ...more[i] })), incoming: YAHOO }))

  it('needs half of the pasted teams to be recognisable', () => {
    expect(judge(['A', 'B', 'C', 'D'])).toBe(true)
    expect(judge(['A', 'B', 'x', 'y'])).toBe(true)
    expect(judge(['A', 'x', 'y', 'z'])).toBe(false)
    expect(judge(['w', 'x', 'y', 'z'])).toBe(false)
    expect(judge([])).toBe(false)
  })

  it('🛑 and does not count the guesses: being the only one left proves nothing', () => {
    const match = matchYahooTeams({ stored: [team(P(1), 'x')], incoming: [team(Y(1), 'A')] })
    expect(match.pairs.map((p) => p.by)).toEqual(['last_left'])
    expect(pastedTeamsAreThisLeague(match)).toBe(false)
  })
})
