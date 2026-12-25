import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * 🛑 THE STARTER GUARD PROTECTED ONLY AUTOPICK'S LAST BRANCH. The queue went first, and a team whose
 * remaining picks were exactly its open starting spots could still be handed a queued skater with no
 * goalie on the roster — an empty seat every week of a best ball season. One guard
 * (lib/live-draft-engine/autopickStarterGuard.ts) now covers the queue, "draft as me", need-based,
 * best available and the Chimmy / orphan drafter.
 */

const hm = vi.hoisted(() => ({
  draftSession: vi.fn(),
  roster: vi.fn(),
  allowed: vi.fn(),
  submitPick: vi.fn(),
  template: vi.fn(),
}))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    league: { findUnique: vi.fn().mockResolvedValue(null) },
    draftSession: { findUnique: hm.draftSession, findFirst: hm.draftSession },
    roster: { findUnique: hm.roster },
  },
}))
vi.mock('@/lib/live-draft-engine/RosterFitValidation', async (orig) => ({
  ...(await orig<typeof import('@/lib/live-draft-engine/RosterFitValidation')>()),
  getAllowedPositionsAndRosterSize: hm.allowed,
}))
vi.mock('@/lib/live-draft-engine/PickSubmissionService', () => ({ submitPick: hm.submitPick }))
vi.mock('@/lib/league/league-draft-template-payload', async (orig) => ({
  ...(await orig<typeof import('@/lib/league/league-draft-template-payload')>()),
  getLeagueDraftTemplatePayload: hm.template,
}))
vi.setConfig({ testTimeout: 60000 })

import { guardCandidates, starterGuardFor } from '@/lib/live-draft-engine/autopickStarterGuard'

// The slow-draft service pulls in most of the draft engine. A cold import can outlast one test's timeout
// on a busy machine, so it is paid once here rather than inside whichever queue test runs first.
beforeAll(async () => {
  await import('@/lib/live-draft-engine/slow-draft/SlowDraftRuntimeService')
}, 900_000)

/** NHL best ball: C, W, D, G starters (one each), two bench spots — six rounds. */
const NHL_SLOTS = [
  { slotName: 'C', allowedPositions: ['C'], starterCount: 1 },
  { slotName: 'W', allowedPositions: ['LW', 'RW', 'W'], starterCount: 1 },
  { slotName: 'D', allowedPositions: ['D'], starterCount: 1 },
  { slotName: 'G', allowedPositions: ['G'], starterCount: 1 },
  { slotName: 'BN', allowedPositions: ['C', 'LW', 'RW', 'D', 'G'], starterCount: 0 },
]

describe('starterGuardFor', () => {
  it('does not bite while the open starting spots can still be filled later', () => {
    const g = starterGuardFor(NHL_SLOTS, ['C', 'LW'], 6) // D and G open, four picks left
    expect(g.mustFill).toBe(false)
    expect(g.allows('C')).toBe(true)
  })

  it('once the picks left only just cover the open spots, only a player who starts there is allowed', () => {
    const g = starterGuardFor(NHL_SLOTS, ['C', 'LW', 'D', 'C', 'RW'], 6) // only G open, one pick left
    expect(g.mustFill).toBe(true)
    expect(g.allows('G')).toBe(true)
    expect(g.allows('C')).toBe(false)
    expect(g.allows('D')).toBe(false)
  })

  it('no template or no rounds means no guard, exactly as before', () => {
    expect(starterGuardFor(null, ['C'], 6).mustFill).toBe(false)
    expect(starterGuardFor(NHL_SLOTS, ['C'], Number.NaN).mustFill).toBe(false)
  })

  it('guardCandidates never empties the board: a forced pick with nobody eligible still picks', () => {
    const g = starterGuardFor(NHL_SLOTS, ['C', 'LW', 'D', 'C', 'RW'], 6)
    const pool = [{ position: 'C' }, { position: 'G' }]
    expect(guardCandidates(g, pool, (p) => p.position)).toEqual([{ position: 'G' }])
    expect(guardCandidates(g, [{ position: 'C' }], (p) => p.position)).toEqual([{ position: 'C' }])
  })
})

describe('queue-first autopick obeys the starter guard', () => {
  const ownPicks = (positions: string[]) =>
    positions.map((position, i) => ({ playerName: `Mine ${i}`, position, overall: i * 2 + 1, rosterId: 'roster-1' }))
  const sessionWith = (own: string[], queue: Array<{ playerName: string; position: string }>) => ({
    status: 'in_progress',
    rounds: 6,
    picks: ownPicks(own),
    queues: [{ userId: 'user-1', order: queue.map((q) => ({ ...q, team: 'BOS', playerId: null })) }],
  })

  beforeEach(() => {
    vi.clearAllMocks()
    hm.allowed.mockResolvedValue({
      draftEligiblePositions: new Set(['C', 'LW', 'RW', 'D', 'G']),
      rosterUnionAllowedPositions: new Set(['C', 'LW', 'RW', 'D', 'G', 'BN']),
      totalRosterSize: 6,
    })
    hm.roster.mockResolvedValue({ platformUserId: 'user-1' })
    hm.submitPick.mockResolvedValue({ success: true })
    hm.template.mockResolvedValue({ template: { slots: NHL_SLOTS } })
  })

  it('skips a queued skater when the last pick must be a goalie, and takes the queued goalie', async () => {
    hm.draftSession.mockResolvedValue(
      sessionWith(['C', 'LW', 'D', 'C', 'RW'], [{ playerName: 'Star Center', position: 'C' }, { playerName: 'Backup Goalie', position: 'G' }]),
    )
    const { tryQueueAutoPick } = await import('@/lib/live-draft-engine/slow-draft/SlowDraftRuntimeService')
    const result = await tryQueueAutoPick('league-1', 'roster-1')
    expect(result).toMatchObject({ success: true, playerName: 'Backup Goalie' })
    expect(hm.submitPick).toHaveBeenCalledTimes(1)
    expect(hm.submitPick).toHaveBeenCalledWith(expect.objectContaining({ playerName: 'Backup Goalie', position: 'G' }))
  })

  it('yields no queue pick when the queue holds no goalie, so guarded best available makes it', async () => {
    hm.draftSession.mockResolvedValue(sessionWith(['C', 'LW', 'D', 'C', 'RW'], [{ playerName: 'Star Center', position: 'C' }]))
    const { tryQueueAutoPick } = await import('@/lib/live-draft-engine/slow-draft/SlowDraftRuntimeService')
    expect(await tryQueueAutoPick('league-1', 'roster-1')).toMatchObject({ success: false })
    expect(hm.submitPick).not.toHaveBeenCalled()
  })

  it('takes the queue in order while the starters can still be filled later', async () => {
    hm.draftSession.mockResolvedValue(sessionWith(['C', 'LW'], [{ playerName: 'Star Center', position: 'C' }, { playerName: 'Backup Goalie', position: 'G' }]))
    const { tryQueueAutoPick } = await import('@/lib/live-draft-engine/slow-draft/SlowDraftRuntimeService')
    expect(await tryQueueAutoPick('league-1', 'roster-1')).toMatchObject({ success: true, playerName: 'Star Center' })
  })
})

/**
 * 🛑 THE GUARD RAN IN A DEVY LEAGUE'S COLLEGE DRAFT, WHERE NO PICK FILLS A STARTING SPOT. Those picks go
 * to DEVY seats; the pro draft built the lineup. Five college rounds against seven NBA starting spots
 * made the guard bite from the first pick, and a college "G" fits no G slot (PG/SG) and a college "F"
 * no F slot (SF/PF) — so a manager's queued guard was skipped and only centers were auto-picked.
 */
describe("a devy league's college draft is not a lineup draft: no starter guard", () => {
  /** An NBA devy lineup with combined spots. What creation writes is NbaRosterTemplates `devy`; any lineup does here. */
  const NBA_DEVY_SLOTS = [
    { slotName: 'G', allowedPositions: ['PG', 'SG'], starterCount: 2 },
    { slotName: 'F', allowedPositions: ['SF', 'PF'], starterCount: 2 },
    { slotName: 'C', allowedPositions: ['C'], starterCount: 1 },
    { slotName: 'FLEX', allowedPositions: ['PG', 'SG', 'SF', 'PF', 'C'], starterCount: 2 },
    { slotName: 'BN', allowedPositions: ['PG', 'SG', 'SF', 'PF', 'C'], starterCount: 0 },
  ]
  const DEVY_COLLEGE = { draftModeLabel: 'college', devyConfig: { enabled: true, devyRounds: [1, 2, 3, 4, 5] } }
  const queue = [{ playerName: 'Queued Guard', position: 'G' }, { playerName: 'Queued Center', position: 'C' }]
  const collegeSession = (extra: Record<string, unknown>) => ({
    status: 'in_progress',
    rounds: 5,
    picks: [],
    queues: [{ userId: 'user-1', order: queue.map((q) => ({ ...q, team: 'DUKE', playerId: null })) }],
    ...extra,
  })

  beforeEach(() => {
    vi.clearAllMocks()
    hm.allowed.mockResolvedValue({
      draftEligiblePositions: new Set(['PG', 'SG', 'SF', 'PF', 'C']),
      rosterUnionAllowedPositions: new Set(['PG', 'SG', 'SF', 'PF', 'C', 'G', 'F', 'FLEX', 'BN']),
      totalRosterSize: 31,
      sport: 'NBA',
    })
    hm.roster.mockResolvedValue({ platformUserId: 'user-1' })
    hm.submitPick.mockResolvedValue({ success: true })
    hm.template.mockResolvedValue({ template: { slots: NBA_DEVY_SLOTS } })
  })

  it('isDevyCollegeDraft: only the college draft of a devy league', async () => {
    const { isDevyCollegeDraft } = await import('@/lib/draft-defaults/startupCollegeDraft')
    expect(isDevyCollegeDraft(DEVY_COLLEGE)).toBe(true)
    // A C2C league's college draft: its college players are set in a lineup and score.
    expect(isDevyCollegeDraft({ draftModeLabel: 'college', devyConfig: null, c2cConfig: { enabled: true } } as never)).toBe(false)
    // The pro draft of the same devy league builds the lineup.
    expect(isDevyCollegeDraft({ draftModeLabel: 'startup_pro', devyConfig: { enabled: true, devyRounds: [] } })).toBe(false)
    expect(isDevyCollegeDraft({ draftModeLabel: null, devyConfig: { enabled: true } })).toBe(false)
    expect(isDevyCollegeDraft(null)).toBe(false)
  })

  it('loadStarterGuard: open for a devy college draft, and still biting without one', async () => {
    const { loadStarterGuard } = await import('@/lib/live-draft-engine/autopickStarterGuard')
    const college = await loadStarterGuard('league-1', [], 5, DEVY_COLLEGE)
    expect(college.mustFill).toBe(false)
    expect(college.allows('G')).toBe(true)

    // Control: the same league, picks and rounds with no session named is the guard as it always was.
    const plain = await loadStarterGuard('league-1', [], 5)
    expect(plain.mustFill).toBe(true)
    expect(plain.allows('G')).toBe(false)
    expect(plain.allows('C')).toBe(true)
  })

  it("takes the manager's queued guard first", async () => {
    hm.draftSession.mockResolvedValue(collegeSession(DEVY_COLLEGE))
    const { tryQueueAutoPick } = await import('@/lib/live-draft-engine/slow-draft/SlowDraftRuntimeService')
    expect(await tryQueueAutoPick('league-1', 'roster-1')).toMatchObject({ success: true, playerName: 'Queued Guard' })
  })

  it('control: the same queue in an ordinary five-round draft skips the guard for the center', async () => {
    hm.draftSession.mockResolvedValue(collegeSession({ draftModeLabel: null, devyConfig: null }))
    const { tryQueueAutoPick } = await import('@/lib/live-draft-engine/slow-draft/SlowDraftRuntimeService')
    expect(await tryQueueAutoPick('league-1', 'roster-1')).toMatchObject({ success: true, playerName: 'Queued Center' })
  })
})

/**
 * 🛑 A C2C LEAGUE'S TEMPLATE HOLDS TWO LINEUPS, PRO AND CAMPUS, AND THE GUARD READ THEM AS ONE. Each of its two
 * startup drafts had its picks seated in the other lineup's spots, so the guard forced nothing: the pro draft
 * allowed nine point guards where the pro lineup takes four, and its last pick was never the missing starter.
 * The slots below are what creation writes (read from a real league, 2026-12-22).
 */
describe("a C2C league's two startup drafts each read their own lineup", () => {
  const slot = (slotName: string, allowedPositions: string[], starterCount: number) => ({ slotName, allowedPositions, starterCount })
  const NBA_C2C_SLOTS = [
    slot('C', ['C'], 2), slot('F', ['SF', 'PF'], 1), slot('G', ['PG', 'SG'], 1), slot('BN', [], 0), slot('IL', [], 0),
    slot('PF', ['PF'], 1), slot('PG', ['PG'], 1), slot('SF', ['SF'], 1), slot('SG', ['SG'], 1),
    slot('UTIL', ['PG', 'SG', 'SF', 'PF', 'C'], 2),
    slot('C2C_C', ['C'], 1), slot('C2C_F', ['F', 'SF', 'PF'], 2), slot('C2C_G', ['G', 'PG', 'SG'], 2), slot('C2C_BN', [], 0),
    slot('CAMPUS', [], 0), slot('C2C_UTIL', ['G', 'F', 'C', 'PG', 'SG', 'SF', 'PF'], 3),
  ]
  const NFL_C2C_SLOTS = [
    slot('BN', [], 0), slot('IR', [], 0), slot('QB', ['QB'], 1), slot('RB', ['RB'], 2), slot('TE', ['TE'], 1), slot('WR', ['WR'], 2),
    slot('FLEX', ['WR', 'RB', 'TE'], 2), slot('TAXI', [], 0), slot('C2C_BN', [], 0), slot('C2C_QB', ['QB'], 1), slot('C2C_RB', ['RB'], 2),
    slot('C2C_TE', ['TE'], 1), slot('C2C_WR', ['WR'], 3), slot('C2C_FLEX', ['QB', 'RB', 'WR', 'TE'], 2), slot('SUPERFLEX', ['QB', 'WR', 'RB', 'TE'], 1),
  ]
  const PRO = { draftModeLabel: 'startup_pro', c2cConfig: { enabled: true, collegeRounds: [] } }
  const COLLEGE = { draftModeLabel: 'college', c2cConfig: { enabled: true, collegeRounds: [1, 2, 3, 4, 5, 6] } }
  const PRO_ROUNDS = 11
  const COLLEGE_ROUNDS = 6

  beforeEach(() => {
    vi.clearAllMocks()
    hm.template.mockResolvedValue({ template: { slots: NBA_C2C_SLOTS } })
  })

  it('templateSlotsForDraft: pro slots for the pro draft, campus slots for the college draft, all of them otherwise', async () => {
    const { templateSlotsForDraft } = await import('@/lib/live-draft-engine/autopickStarterGuard')
    const names = (session: unknown) => templateSlotsForDraft(NBA_C2C_SLOTS, session as never).map((s) => s.slotName)
    expect(names(PRO)).toEqual(['C', 'F', 'G', 'BN', 'IL', 'PF', 'PG', 'SF', 'SG', 'UTIL', 'CAMPUS'])
    expect(names(COLLEGE)).toEqual(['C2C_C', 'C2C_F', 'C2C_G', 'C2C_BN', 'C2C_UTIL'])
    // A merged C2C draft fills both lineups in one draft, and a devy or ordinary draft has one lineup.
    expect(templateSlotsForDraft(NBA_C2C_SLOTS, { draftModeLabel: null, c2cConfig: { enabled: true, collegeRounds: [12, 13] } })).toBe(NBA_C2C_SLOTS)
    expect(templateSlotsForDraft(NBA_C2C_SLOTS, { draftModeLabel: 'startup_pro', devyConfig: { enabled: true } })).toBe(NBA_C2C_SLOTS)
    expect(templateSlotsForDraft(NBA_C2C_SLOTS, null)).toBe(NBA_C2C_SLOTS)
  })

  it('pro draft: a sixth point guard is refused once PG, G, both UTIL and the one spare pick are taken', async () => {
    const { loadStarterGuard } = await import('@/lib/live-draft-engine/autopickStarterGuard')
    // Ten pro starting spots, eleven rounds: four point guards start, a fifth is the spare, six spots stay open.
    const own = ['PG', 'PG', 'PG', 'PG', 'PG']
    const guard = await loadStarterGuard('league-1', own, PRO_ROUNDS, PRO)
    expect(guard.mustFill).toBe(true)
    expect(guard.allows('PG')).toBe(false)
    expect(guard.allows('C')).toBe(true)
    // Control: read as one lineup, the campus G and UTIL spots took him.
    expect((await loadStarterGuard('league-1', own, PRO_ROUNDS)).allows('PG')).toBe(true)
  })

  it('pro draft: the last pick must be the missing center', async () => {
    const { loadStarterGuard } = await import('@/lib/live-draft-engine/autopickStarterGuard')
    // Ten picks: every pro starter but one C, and one spare guard on the bench.
    const own = ['C', 'PG', 'SG', 'SF', 'PF', 'PG', 'SF', 'PG', 'SG', 'PG']
    const guard = await loadStarterGuard('league-1', own, PRO_ROUNDS, PRO)
    expect(guard.open.map((o) => `${o.slotName}x${o.count}`)).toEqual(['Cx1'])
    expect(guard.allows('C')).toBe(true)
    expect(guard.allows('SG')).toBe(false)
    // Control: with eight campus spots "open" too, any position was allowed and the C could stay empty.
    expect((await loadStarterGuard('league-1', own, PRO_ROUNDS)).allows('SG')).toBe(true)
  })

  it('college draft: a fifth center is refused once the campus C and all three UTIL are taken', async () => {
    const { loadStarterGuard } = await import('@/lib/live-draft-engine/autopickStarterGuard')
    const own = ['C', 'C', 'C', 'C']
    const guard = await loadStarterGuard('league-1', own, COLLEGE_ROUNDS, COLLEGE)
    expect(guard.mustFill).toBe(true)
    expect(guard.allows('C')).toBe(false)
    // A college guard or forward still has a campus spot: unlike a devy draft, this one is guarded.
    expect(guard.allows('G')).toBe(true)
    expect(guard.allows('F')).toBe(true)
    // Control: the pro C and UTIL spots took the extra centers.
    expect((await loadStarterGuard('league-1', own, COLLEGE_ROUNDS)).allows('C')).toBe(true)
  })

  it('college football: a fourth quarterback is refused once the campus QB and both FLEX are taken', async () => {
    hm.template.mockResolvedValue({ template: { slots: NFL_C2C_SLOTS } })
    const { loadStarterGuard } = await import('@/lib/live-draft-engine/autopickStarterGuard')
    const own = ['QB', 'QB', 'QB']
    const guard = await loadStarterGuard('league-1', own, COLLEGE_ROUNDS, COLLEGE)
    expect(guard.allows('QB')).toBe(false)
    expect(guard.allows('RB')).toBe(true)
    expect((await loadStarterGuard('league-1', own, COLLEGE_ROUNDS)).allows('QB')).toBe(true)
  })
})

/**
 * 🛑 A MERGED DRAFT'S COLLEGE ROUNDS ARE NOT PICKS LEFT FOR THE PRO LINEUP. Counted as if they were, the guard stayed
 * open until the pro rounds were over and a team could leave the draft with no center. Each side is guarded by its own
 * rounds, picks and spots.
 */
describe('one merged Devy or C2C draft guards each side by itself', () => {
  const slot = (slotName: string, allowedPositions: string[], starterCount: number) => ({ slotName, allowedPositions, starterCount })
  const PRO_SLOTS = [slot('PG', ['PG'], 1), slot('SF', ['SF'], 1), slot('C', ['C'], 1), slot('BN', [], 0)]
  const CAMPUS_SLOTS = [slot('C2C_G', ['G', 'PG', 'SG'], 1), slot('C2C_C', ['C'], 1), slot('C2C_BN', [], 0)]
  const C2C = { draftModeLabel: null, c2cConfig: { enabled: true, collegeRounds: [5, 6, 7] } }
  const DEVY = { draftModeLabel: null, devyConfig: { enabled: true, devyRounds: [5, 6, 7] } }
  const guard = async (slots: unknown[], session: unknown, round: number, own: Array<[string, number]>, withTurn = true) => {
    vi.clearAllMocks()
    hm.template.mockResolvedValue({ template: { slots } })
    const { loadStarterGuard } = await import('@/lib/live-draft-engine/autopickStarterGuard')
    return loadStarterGuard('league-1', own.map(([position]) => position), 7, session as never, withTurn ? { round, ownRounds: own.map(([, r]) => r) } : undefined)
  }

  it('the last pro round must take the missing center, whatever college rounds follow', async () => {
    const own: Array<[string, number]> = [['PG', 1], ['SF', 2], ['PG', 3]]
    for (const [slots, session] of [[[...PRO_SLOTS, ...CAMPUS_SLOTS], C2C], [[...PRO_SLOTS, slot('DEVY', [], 0)], DEVY]] as const) {
      const last = await guard([...slots], session, 4, own)
      expect(last.mustFill).toBe(true)
      expect([last.allows('C'), last.allows('PG')]).toEqual([true, false])
      // Control: with the college rounds counted, any position was allowed.
      expect((await guard([...slots], session, 4, own, false)).allows('PG')).toBe(true)
    }
  })

  it('a C2C college round reads the campus lineup and the college players already drafted', async () => {
    const own: Array<[string, number]> = [['C', 1], ['C', 2], ['SF', 3], ['PG', 4], ['G', 5], ['G', 6]]
    const last = await guard([...PRO_SLOTS, ...CAMPUS_SLOTS], C2C, 7, own)
    // Two pro centers do not fill the campus C.
    expect([last.mustFill, last.allows('C'), last.allows('G')]).toEqual([true, true, false])
  })

  it('a Devy college round fills a DEVY seat, so nothing is forced', async () => {
    expect((await guard([...PRO_SLOTS, slot('DEVY', [], 0)], DEVY, 7, [['PG', 1]])).mustFill).toBe(false)
  })
})
