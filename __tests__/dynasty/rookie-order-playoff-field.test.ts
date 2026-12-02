/**
 * Dynasty walkthrough, batch A (owner, 2026-12-01): the rookie draft a league actually gets.
 *  - every team that missed the playoffs picks before every playoff team, and the playoff field by finish;
 *  - "Reverse Max PF" ranks on true Max PF where the league has it, not on points scored.
 * The created draft takes the rookie-order engine's order (lib/rookie-order/nextDraftRookieOrder.ts); the
 * standings sort in createNextLeagueDraft is only the fallback, and now keeps the playoff field together too.
 */
import { describe, expect, it } from 'vitest'
import { rookieOrderFromStandings } from '@/lib/live-draft-engine/createNextLeagueDraft'
import { engineConfigForMethod, engineRookieOrderForNextDraft } from '@/lib/rookie-order/nextDraftRookieOrder'
import type { LoadedRookieOrderInput } from '@/lib/rookie-order/loadRookieOrderInput'

// Six teams, four make the playoffs. A beat C in the final; B and D lost in the semifinals.
// E and F missed the playoffs, but E has the better record and more points than the semifinalist D.
const ROWS = [
  { id: 'A', wins: 10, losses: 3, ties: 0, pointsFor: 1600, playoffSeed: 1 },
  { id: 'C', wins: 9, losses: 4, ties: 0, pointsFor: 1550, playoffSeed: 2 },
  { id: 'B', wins: 8, losses: 5, ties: 0, pointsFor: 1500, playoffSeed: 3 },
  { id: 'D', wins: 6, losses: 7, ties: 0, pointsFor: 1300, playoffSeed: 4 },
  { id: 'E', wins: 6, losses: 7, ties: 0, pointsFor: 1450, playoffSeed: null },
  { id: 'F', wins: 3, losses: 10, ties: 0, pointsFor: 1200, playoffSeed: null },
]
const FINALISTS = { championId: 'A', runnerUpId: 'C' }

describe('the fallback standings sort keeps the playoff field together', () => {
  it('both teams that missed the playoffs pick before the semifinal losers', () => {
    for (const method of ['reverse_standings', 'max_pf']) {
      const order = rookieOrderFromStandings(ROWS, { method, ...FINALISTS })
      expect(order.slice(0, 2).sort(), method).toEqual(['E', 'F'])
      expect(order.slice(2), method).toEqual(['D', 'B', 'C', 'A'])
    }
  })

  it('no seeds on file: the old order exactly', () => {
    const unseeded = ROWS.map(({ playoffSeed: _s, ...r }) => r)
    expect(rookieOrderFromStandings(unseeded, { method: 'reverse_standings', ...FINALISTS })).toEqual(['F', 'D', 'E', 'B', 'C', 'A'])
  })
})

describe('the engine order for a new rookie draft', () => {
  const loaded = (overrides: Partial<LoadedRookieOrderInput['input']> = {}) =>
    ({
      source: 'native',
      season: 2026,
      input: {
        teams: ROWS.map((r) => ({
          teamId: r.id, name: r.id, wins: r.wins, losses: r.losses, ties: r.ties, pointsFor: r.pointsFor,
          // F benched its stars: fewest points, but a Max PF above E's.
          maxPf: r.id === 'F' ? 1700 : r.pointsFor + 100,
          playoffSeed: r.playoffSeed,
        })),
        regularSeasonComplete: true,
        playoffGames: [
          { round: 1, kind: 'championship', teamA: 'A', teamB: 'D', winner: 'A' },
          { round: 1, kind: 'championship', teamA: 'C', teamB: 'B', winner: 'C' },
          { round: 2, kind: 'championship', teamA: 'A', teamB: 'C', winner: 'A' },
        ],
        lowerBracket: null,
        ...overrides,
      },
    }) as unknown as LoadedRookieOrderInput
  const ids = ROWS.map((r) => r.id)

  it('worst record first, then the playoff field by finish', async () => {
    const order = await engineRookieOrderForNextDraft({ leagueId: 'L', method: 'reverse_standings', seasonTeamIds: ids, load: async () => loaded() })
    expect(order).toEqual(['F', 'E', 'D', 'B', 'C', 'A'])
  })

  it('Reverse Max PF: the tanking team picks on its Max PF, not its points', async () => {
    const order = await engineRookieOrderForNextDraft({ leagueId: 'L', method: 'max_pf', seasonTeamIds: ids, load: async () => loaded() })
    expect(order).toEqual(['E', 'F', 'D', 'B', 'C', 'A'])
    expect(engineConfigForMethod('max_pf').nonPlayoff).toBe('reverse_max_pf')
  })

  it('null when it cannot seat this draft: another season\'s teams, a season still being played, nothing to read', async () => {
    expect(await engineRookieOrderForNextDraft({ leagueId: 'L', method: 'max_pf', seasonTeamIds: [...ids, 'G'], load: async () => loaded() })).toBeNull()
    expect(await engineRookieOrderForNextDraft({ leagueId: 'L', method: 'max_pf', seasonTeamIds: ids, load: async () => loaded({ regularSeasonComplete: false }) })).toBeNull()
    expect(await engineRookieOrderForNextDraft({ leagueId: 'L', method: 'max_pf', seasonTeamIds: ids, load: async () => null })).toBeNull()
  })
})
