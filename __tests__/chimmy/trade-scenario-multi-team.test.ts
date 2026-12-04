/**
 * Chimmy and 3- or 4-team trades, owner's decision 2026-11-30: "grade your side". Before: any trade whose received
 * players sat on more than one other roster was refused ("only two-team trades are compared"). Now the viewer's side
 * — everything given against everything received — gets its grade and its lineup before/after; each partner is named
 * with what it sends; and the partners' sides are NOT graded, because the sentence rarely says where the viewer's
 * players go. Nothing invents a destination for them: the lineup counts them as released.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { buildTradeScenario, renderTradeScenarioBlock, type TradeScenarioDeps } from '@/lib/chimmy/tradeScenarioGrounding'
import type { CanonicalWorld } from '@/lib/decision-os/world/facts'
import { gradeTrade } from '@/lib/decision-os/trade/tradeGrade'

const team = (teamId: string, managerUserId: string, displayName: string) =>
  ({ teamId, managerUserId, displayName, ownerName: `${displayName}Owner` }) as unknown as CanonicalWorld['teams'][number]
const roster = (rosterId: string, teamId: string, playerIds: string[]) =>
  ({ rosterId, teamId, playerIds }) as unknown as CanonicalWorld['rosters'][number]

const WORLD = {
  league: { sport: 'NFL', season: 2026, isDynasty: true },
  teams: [team('t1', 'viewer-1', 'My Team'), team('t2', 'u2', 'Rival'), team('t3', 'u3', 'Third'), team('t4', 'u4', 'Fourth'), team('t5', 'u5', 'Fifth'), team('t6', 'u6', 'Sixth')],
  rosters: [
    roster('r1', 't1', ['p-bijan', 'p-gw']),
    roster('r2', 't2', ['p-puka']),
    roster('r3', 't3', ['p-lamb']),
    roster('r4', 't4', ['p-hall']),
    roster('r5', 't5', ['p-kelce']),
    roster('r6', 't6', ['p-allen']),
  ],
} as unknown as CanonicalWorld

const NAMES = new Map([
  ['p-bijan', { name: 'Bijan Robinson', position: 'RB' }],
  ['p-gw', { name: 'Garrett Wilson', position: 'WR' }],
  ['p-puka', { name: 'Puka Nacua', position: 'WR' }],
  ['p-lamb', { name: 'CeeDee Lamb', position: 'WR' }],
  ['p-hall', { name: 'Breece Hall', position: 'RB' }],
  ['p-kelce', { name: 'Travis Kelce', position: 'TE' }],
  ['p-allen', { name: 'Josh Allen', position: 'QB' }],
])

const GRADE = gradeTrade({
  giveValue: 9000, getValue: 9900, giveMarket: 9000, getMarket: 9900, unpriced: 0, giveCount: 2, getCount: 2,
  basis: 'Dynasty · 1QB · 12 teams · PPR', scoringApplied: false, needApplied: false, needGap: null, lines: [], moves: [],
})

const evaluate = vi.fn()
let deps: TradeScenarioDeps
beforeEach(() => {
  evaluate.mockReset()
  evaluate.mockResolvedValue({
    rosterImpact: {
      startingPointsBefore: 110, startingPointsAfter: 114.5, startingPointsDelta: 4.5, blockedReason: null,
      unpricedExcluded: 0, depth: [], replacement: [], unit: 'league_points_week', week: 13,
    },
  })
  deps = {
    resolveWorld: vi.fn(async () => WORLD),
    loadPlayerNames: vi.fn(async () => NAMES),
    evaluate,
    grade: vi.fn(async () => GRADE),
    saveReceipt: vi.fn(async () => ({ id: 'rcpt_multi' })),
  } as unknown as TradeScenarioDeps
})

const run = (message: string) => buildTradeScenario({ message, leagueId: 'league-1', userId: 'viewer-1' }, deps)

describe('a 3-team trade', () => {
  it('is graded on the viewer’s side, names each partner and what it sends, and grades no partner', async () => {
    const s = await run('Should I trade Bijan Robinson and Garrett Wilson for Puka Nacua and CeeDee Lamb?')
    expect(s?.status).toBe('ready')
    if (s?.status !== 'ready') return
    expect(s.value.grade).toBe(GRADE.graded ? GRADE.letter : null)
    expect(s.value.partnerGrade).toBeNull()
    expect(s.partnerTeamName).toBe('Rival and Third')
    expect(s.partners).toEqual([
      { teamName: 'Rival', sends: [{ playerId: 'p-puka', name: 'Puka Nacua', position: 'WR' }] },
      { teamName: 'Third', sends: [{ playerId: 'p-lamb', name: 'CeeDee Lamb', position: 'WR' }] },
    ])
  })

  it('computes the viewer’s lineup from real senders, and invents no destination for what the viewer gives', async () => {
    const s = await run('Should I trade Bijan Robinson for Puka Nacua and CeeDee Lamb?')
    expect(s?.status === 'ready' && s.lineup).toEqual({ before: 110, after: 114.5, delta: 4.5, unit: 'league_points_week' })
    const args = evaluate.mock.calls[0]![0]
    expect(args.viewerReleasedPlayerIds).toEqual(['p-bijan'])
    expect(args.assets.map((a: { playerId: string; fromRosterId: string; toRosterId: string }) => [a.playerId, a.fromRosterId, a.toRosterId]))
      .toEqual([['p-puka', 'r2', 'r1'], ['p-lamb', 'r3', 'r1']])
  })

  it('the prompt lists each partner and says only the viewer’s side is graded', async () => {
    const block = renderTradeScenarioBlock((await run('Should I trade Bijan Robinson for Puka Nacua and CeeDee Lamb?'))!)
    expect(block).toContain('A 3-team trade. You give: Bijan Robinson (RB). You get: Puka Nacua (WR) from Rival; CeeDee Lamb (WR) from Third.')
    expect(block).toContain('Only YOUR side is graded')
    expect(block).not.toContain("side grades")
  })
})

describe('limits', () => {
  it('a 4-team trade is graded', async () => {
    const s = await run('Should I trade Bijan Robinson for Puka Nacua, CeeDee Lamb and Breece Hall?')
    expect(s?.status === 'ready' && s.partners?.length).toBe(3)
  })

  // Changed 2026-12-02: the limit moved from four teams to five (owner: "i would say up to 5 teams").
  it('a 5-team trade is graded', async () => {
    const s = await run('Should I trade Bijan Robinson for Puka Nacua, CeeDee Lamb, Breece Hall and Travis Kelce?')
    expect(s?.status === 'ready' && s.partners?.length).toBe(4)
  })

  it('a 6-team trade is refused, saying five teams is the limit', async () => {
    const s = await run('Should I trade Bijan Robinson for Puka Nacua, CeeDee Lamb, Breece Hall, Travis Kelce and Josh Allen?')
    expect(s).toMatchObject({ status: 'unresolved', reason: 'multiple_partners' })
    if (s?.status === 'unresolved') expect(s.detail).toContain('up to 5 teams')
  })

  it('a received pick in a multi-team trade must name its team', async () => {
    const unnamed = await run('Should I trade Bijan Robinson for Puka Nacua, CeeDee Lamb and a 2027 1st?')
    expect(unnamed).toMatchObject({ status: 'unresolved', reason: 'pick_partner_unclear' })
    const named = await run('Should I trade Bijan Robinson for Puka Nacua, CeeDee Lamb and a 2027 1st (FourthOwner)?')
    expect(named?.status === 'ready' && named.partners?.map((p) => [p.teamName, p.sends.map((x) => x.name)])).toEqual([
      ['Rival', ['Puka Nacua']], ['Third', ['CeeDee Lamb']], ['Fourth', [expect.stringMatching(/2027 1st/)]],
    ])
  })
})

describe('CONTROL: a two-team trade is unchanged', () => {
  it('one partner, no partners list, the lineup from the one engine', async () => {
    const s = await run('Should I trade Bijan Robinson for Puka Nacua?')
    expect(s?.status === 'ready' && s.partners).toBeUndefined()
    expect(s?.status === 'ready' && s.partnerTeamName).toBe('Rival')
  })
})
