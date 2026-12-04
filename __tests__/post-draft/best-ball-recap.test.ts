/**
 * Best ball audit item H: the draft recap says what decides a best ball roster. Every team's position counts and
 * depth shortfalls, its QB stacks and its bye pile-ups, plus one league line. Pins the rules (`buildBestBallDraftRecap`)
 * and the league lookup (`bestBallRecapForLeague`).
 */
import { describe, expect, it, vi } from 'vitest'
import { builtInBestBallTemplate } from '@/lib/bestball/sportTemplates'
import { buildBestBallDraftRecap, type BestBallRecapPick } from '@/lib/post-draft/bestBallRecap'
import { bestBallRecapForLeague } from '@/lib/post-draft/bestBallRecapLoader'

const NFL = builtInBestBallTemplate('NFL', 'private_league')!
const SEATS = ['QB', 'RB', 'WR', 'TE']
const pk = (playerName: string, position: string, team: string | null): BestBallRecapPick => ({ playerName, position, team })

// Mine: every target met, a three-man KC stack.
const MINE = {
  rosterId: 'r1',
  displayName: 'Gridiron Gang',
  picks: [
    pk('Pat Arrow', 'QB', 'KC'), pk('Rae Rice', 'WR', 'KC'), pk('Tom Kel', 'TE', 'KC'), pk('Joe Bur', 'QB', 'CIN'),
    pk('Run One', 'RB', 'BUF'), pk('Run Two', 'RB', 'MIA'), pk('Run Three', 'RB', 'SF'), pk('Run Four', 'RB', 'ATL'),
    pk('Wide One', 'WR', 'DET'), pk('Wide Two', 'WR', 'GB'), pk('Wide Three', 'WR', 'LAR'), pk('Wide Four', 'WR', 'NYJ'),
    pk('Tight Two', 'TE', 'DEN'), pk('Team D', 'DEF', 'SEA'),
  ],
}
// Theirs: one QB, one TE, and five players off in week 7. Two Dallas backs are not a stack (no QB).
const THEIRS = {
  rosterId: 'r2',
  displayName: 'Bench Mob',
  picks: [
    pk('Solo Q', 'QB', 'BUF'), pk('Back A', 'RB', 'DAL'), pk('Back B', 'RB', 'DAL'), pk('Back C', 'RB', 'NYG'), pk('Back D', 'RB', 'PHI'),
    pk('Back E', 'RB', 'TEN'), pk('Back F', 'RB', 'IND'), pk('Wr A', 'WR', 'CHI'), pk('Wr B', 'WR', 'HOU'), pk('Wr C', 'WR', 'JAX'),
    pk('Wr D', 'WR', 'LV'), pk('Wr E', 'WR', 'NO'), pk('Wr F', 'WR', 'PIT'), pk('Lone Te', 'TE', 'TB'),
  ],
}
const WEEK7 = new Set(['BUF', 'DAL', 'NYG', 'PHI'])
// Only the week-7 clubs have a known bye here; the rest are unknown, which is never a pile-up.
const byeWeekFor = (team: string | null) => (team && WEEK7.has(team) ? 7 : null)

describe('buildBestBallDraftRecap', () => {
  const recap = buildBestBallDraftRecap({ sport: 'NFL', teams: [MINE, THEIRS], template: NFL, seatedPositions: SEATS, byeWeekFor })!

  it('counts every position in the template order, then the rest', () => {
    expect(recap.teams[0]!.counts.map((c) => `${c.position} ${c.count}`)).toEqual(['QB 2', 'RB 4', 'WR 5', 'TE 2', 'DEF 1'])
  })

  it('says where a team fell short, with no kicker target in a league with no K slot', () => {
    expect(recap.teams[0]!.short).toBeNull()
    expect(recap.teams[1]!.short).toBe('QB 1 of 2, TE 1 of 2')
  })

  it('🛑 a QB stack is a quarterback with a pass catcher from his own club, never two backs', () => {
    expect(recap.teams[0]!.stacks).toEqual([{ team: 'KC', players: ['P. Arrow', 'R. Rice', 'T. Kel'] }])
    expect(recap.teams[1]!.stacks).toEqual([])
  })

  it('a bye pile-up is four or more off the same week', () => {
    expect(recap.teams[1]!.byeClusters).toEqual([{ week: 7, count: 5 }])
    expect(recap.teams[0]!.byeClusters).toEqual([])
    // Three off one week is ordinary on a 14-man roster: not a pile-up.
    const three = { ...THEIRS, picks: THEIRS.picks.filter((p) => p.playerName !== 'Back A' && p.playerName !== 'Back B') }
    expect(buildBestBallDraftRecap({ sport: 'NFL', teams: [three], template: NFL, seatedPositions: SEATS, byeWeekFor })!.teams[0]!.byeClusters).toEqual([])
  })

  it('writes each team as one line', () => {
    expect(recap.teams[0]!.line).toBe(
      'Gridiron Gang: QB 2, RB 4, WR 5, TE 2, DEF 1. Every best ball depth target met. QB stack: KC (P. Arrow, R. Rice, T. Kel).',
    )
    expect(recap.teams[1]!.line).toBe(
      'Bench Mob: QB 1, RB 6, WR 6, TE 1. Short of best ball depth: QB 1 of 2, TE 1 of 2. 5 players share the week 7 bye.',
    )
  })

  it('the league line: how many came up short and at what, how many stacked, the worst bye pile-up', () => {
    expect(recap.headline).toBe(
      'Best ball: 1 of 2 teams finished short of a depth target, most often QB. 1 of 2 drafted a QB stack. Biggest bye pile-up: Bench Mob, 5 players off in week 7.',
    )
  })

  it('the most-missed position is the one most teams missed', () => {
    const noTe = (id: string) => ({ rosterId: id, displayName: id, picks: MINE.picks.filter((p) => p.position !== 'TE') })
    const r = buildBestBallDraftRecap({ sport: 'NFL', teams: [noTe('a'), noTe('b'), THEIRS], template: NFL, seatedPositions: SEATS })!
    expect(r.headline).toMatch(/^Best ball: 3 of 3 teams finished short of a depth target, most often TE\./)
  })

  it('all met, nobody stacked, no byes known', () => {
    const r = buildBestBallDraftRecap({ sport: 'NFL', teams: [{ ...MINE, picks: MINE.picks.map((p) => ({ ...p, team: null })) }], template: NFL, seatedPositions: SEATS })!
    expect(r.headline).toBe('Best ball: all 1 teams met every depth target. Nobody drafted a QB stack.')
    expect(r.teams[0]!.byeClusters).toEqual([])
  })

  it('no stacks outside football, and nothing for a draft with no picks', () => {
    const nba = builtInBestBallTemplate('NBA', 'standard')!
    const team = { rosterId: 'n', displayName: 'Hoops', picks: [pk('Guard One', 'PG', 'BOS'), pk('Guard Two', 'SG', 'BOS')] }
    const r = buildBestBallDraftRecap({ sport: 'NBA', teams: [team], template: nba })!
    expect(r.teams[0]!.stacks).toEqual([])
    expect(r.headline).not.toMatch(/stack/)
    expect(buildBestBallDraftRecap({ sport: 'NFL', teams: [{ ...MINE, picks: [] }], template: NFL })).toBeNull()
  })
})

describe('bestBallRecapForLeague', () => {
  const bestBallLeague = { sport: 'NFL', season: 2026, bestBallMode: true, leagueVariant: null, leagueType: 'best_ball', settings: {} }
  const deps = (over: Record<string, unknown> = {}) => ({
    league: async () => bestBallLeague,
    templateRow: async () => null,
    seatedPositions: async () => SEATS,
    byeWeeks: async () => ({ BUF: 7, DAL: 7, NYG: 7, PHI: 7 }),
    ...over,
  })

  it('is null outside a best ball league, without reading a template', async () => {
    const templateRow = vi.fn(async () => null)
    expect(await bestBallRecapForLeague('L1', [MINE], deps({ league: async () => ({ ...bestBallLeague, bestBallMode: false, leagueType: 'redraft' }), templateRow }))).toBeNull()
    expect(templateRow).not.toHaveBeenCalled()
  })

  it('🛑 an empty template table still gives notes, from the built-in template, and reads the season byes', async () => {
    const templateRow = vi.fn(async () => null)
    const byeWeeks = vi.fn(async () => ({ BUF: 7, DAL: 7, NYG: 7, PHI: 7 }))
    const r = await bestBallRecapForLeague('L1', [MINE, THEIRS], deps({ templateRow, byeWeeks }))
    expect(templateRow).toHaveBeenCalledWith('NFL', 'private_league')
    expect(byeWeeks).toHaveBeenCalledWith('NFL', 2026)
    expect(r?.teams[1]!.short).toBe('QB 1 of 2, TE 1 of 2')
    expect(r?.teams[1]!.byeClusters).toEqual([{ week: 7, count: 5 }])
  })

  it('matches a club by name as well as code, as the draft pool does', async () => {
    const named = { ...THEIRS, picks: THEIRS.picks.map((p) => (p.team === 'DAL' ? { ...p, team: 'Dallas Cowboys' } : p)) }
    const r = await bestBallRecapForLeague('L1', [named], deps())
    expect(r?.teams[0]!.byeClusters).toEqual([{ week: 7, count: 5 }])
  })

  it('a failed seat or bye read never sinks the notes', async () => {
    const r = await bestBallRecapForLeague('L1', [THEIRS], deps({
      seatedPositions: async () => { throw new Error('no template') },
      byeWeeks: async () => { throw new Error('no schedule') },
    }))
    // No seats known: every target is kept, the kicker's included. No byes known: no bye note.
    expect(r?.teams[0]!.short).toBe('QB 1 of 2, TE 1 of 2, K 0 of 1')
    expect(r?.teams[0]!.byeClusters).toEqual([])
  })

  it('never throws: a failed league read is no notes', async () => {
    expect(await bestBallRecapForLeague('L1', [MINE], deps({ league: async () => { throw new Error('db down') } }))).toBeNull()
  })
})
