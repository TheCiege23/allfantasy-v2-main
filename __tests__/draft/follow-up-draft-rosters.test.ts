import { describe, it, expect, vi, beforeEach } from 'vitest'

/**
 * What a league's SECOND draft does to rosters.
 *  - A rookie draft ADDS to a dynasty roster; it used to replace `draftPicks` (the roster
 *    fallback) with four rookies and leave them out of the lineup entirely.
 *  - A keeper league's year-two draft REBUILDS the lineup; "keep an existing lineup" used to keep
 *    last year's.
 */

const m = vi.hoisted(() => ({
  sessionFindFirst: vi.fn(),
  sessionCount: vi.fn(),
  rosterFindFirst: vi.fn(),
  rosterUpdate: vi.fn(),
  template: vi.fn(),
}))

vi.mock('@/lib/prisma', () => ({
  prisma: {
    league: { findUnique: vi.fn().mockResolvedValue(null) },
    draftSession: { findFirst: m.sessionFindFirst, count: m.sessionCount },
    roster: { findFirst: m.rosterFindFirst, update: m.rosterUpdate },
  },
}))
vi.mock('@/lib/league/league-draft-template-payload', () => ({ getLeagueDraftTemplatePayload: m.template }))

import { addFollowUpDraftPlayers, finalizeRosterAssignments, stillRosteredDraftPicks } from '@/lib/live-draft-engine/RosterAssignmentService'

const template = {
  slots: [
    { slotName: 'QB', starterCount: 1, allowedPositions: ['QB'], slotOrder: 1 },
    { slotName: 'RB', starterCount: 1, allowedPositions: ['RB'], slotOrder: 2 },
  ],
}

const pick = (overall: number, playerId: string, position: string, rosterId = 'R-a') => ({
  overall,
  rosterId,
  playerId,
  playerName: `Player ${playerId}`,
  position,
  team: 'DAL',
  byeWeek: null,
  pickMetadata: null,
})

const lastYear = {
  players: ['q1', 'r1', 'r2'],
  starters: ['q1', 'r1'],
  lineup_sections: {
    starters: [
      { id: 'q1', name: 'Player q1', position: 'QB', team: 'DAL' },
      { id: 'r1', name: 'Player r1', position: 'RB', team: 'DAL' },
    ],
    bench: [{ id: 'r2', name: 'Player r2', position: 'RB', team: 'DAL' }],
    ir: [],
    taxi: [],
    devy: [],
  },
  draftPicks: [
    { playerId: 'q1', playerName: 'Player q1', position: 'QB' },
    { playerId: 'r1', playerName: 'Player r1', position: 'RB' },
    { playerId: 'r2', playerName: 'Player r2', position: 'RB' },
  ],
}

beforeEach(() => {
  vi.clearAllMocks()
  m.template.mockResolvedValue({ template })
  m.rosterUpdate.mockResolvedValue({})
})

describe('a follow-up draft adds to rosters', () => {
  it('appends to draftPicks and the bench, keeps the lineup, and is idempotent', () => {
    const rookies = [
      { playerId: 'rk1', playerName: 'Rookie One', position: 'RB', team: 'NYG' },
      { playerId: 'rk2', playerName: 'Rookie Two', position: 'WR', team: 'SEA' },
    ]
    const once = addFollowUpDraftPlayers(lastYear, rookies, template as never)
    expect((once.draftPicks as unknown[]).length).toBe(5)
    expect(once.starters).toEqual(['q1', 'r1'])
    const bench = (once.lineup_sections as { bench: Array<{ id: string }> }).bench.map((p) => p.id)
    expect(bench).toEqual(['r2', 'rk1', 'rk2'])
    expect(once.players).toEqual(['q1', 'r1', 'r2', 'rk1', 'rk2'])

    const twice = addFollowUpDraftPlayers(once, rookies, template as never)
    expect(twice.draftPicks).toEqual(once.draftPicks)
    expect((twice.lineup_sections as { bench: unknown[] }).bench).toHaveLength(3)
  })

  it('adds a rookie to the bench even when the live snapshot already recorded the pick', () => {
    const rookie = { playerId: 'rk1', playerName: 'Rookie One', position: 'RB', team: 'NYG' }
    const live = { ...lastYear, draftPicks: [...lastYear.draftPicks, rookie] }
    const once = addFollowUpDraftPlayers(live, [rookie], template as never)
    expect((once.draftPicks as unknown[])).toHaveLength(4)
    expect((once.lineup_sections as { bench: Array<{ id: string }> }).bench.map(row => row.id)).toEqual(['r2', 'rk1'])
    const twice = addFollowUpDraftPlayers(once, [rookie], template as never)
    expect((twice.lineup_sections as { bench: unknown[] }).bench).toHaveLength(2)
  })

  it('finalizing a rookie draft goes through the add path, not the replace path', async () => {
    m.sessionFindFirst.mockResolvedValue({
      id: 'draft-2',
      status: 'completed',
      draftModeLabel: 'rookie',
      createdAt: new Date('2027-05-01'),
      picks: [pick(1, 'rk1', 'RB')],
    })
    m.sessionCount.mockResolvedValue(1)
    m.rosterFindFirst.mockResolvedValue({ id: 'R-a', playerData: lastYear })

    await finalizeRosterAssignments('L1')

    const written = m.rosterUpdate.mock.calls[0]![0].data.playerData as typeof lastYear
    expect(written.draftPicks.map((p) => p.playerId)).toEqual(['q1', 'r1', 'r2', 'rk1'])
    expect(written.starters).toEqual(['q1', 'r1'])
  })
})

describe("a full draft after another draft rebuilds the lineup", () => {
  const yearTwo = {
    id: 'draft-2',
    status: 'completed',
    draftModeLabel: 'standard',
    createdAt: new Date('2027-08-20'),
    picks: [pick(1, 'q9', 'QB'), pick(2, 'r9', 'RB')],
  }

  it("replaces last year's lineup (legacy roster with no marker, earlier draft exists)", async () => {
    m.sessionFindFirst.mockResolvedValue(yearTwo)
    m.sessionCount.mockResolvedValue(1)
    m.rosterFindFirst.mockResolvedValue({ id: 'R-a', playerData: lastYear })

    await finalizeRosterAssignments('L1')

    const written = m.rosterUpdate.mock.calls[0]![0].data.playerData as Record<string, unknown>
    expect(written.starters).toEqual(['q9', 'r9'])
    expect(written.lineup_draft_session_id).toBe('draft-2')
  })

  it('keeps a lineup this same draft built (a re-run must not clobber manual edits)', async () => {
    m.sessionFindFirst.mockResolvedValue(yearTwo)
    m.sessionCount.mockResolvedValue(1)
    const edited = { ...lastYear, starters: ['q9', 'bench-guy'], lineup_draft_session_id: 'draft-2' }
    m.rosterFindFirst.mockResolvedValue({ id: 'R-a', playerData: edited })

    await finalizeRosterAssignments('L1')

    const written = m.rosterUpdate.mock.calls[0]![0].data.playerData as Record<string, unknown>
    expect(written.starters).toEqual(['q9', 'bench-guy'])
  })

  it("keeps the first draft's own lineup on a re-run (no earlier draft)", async () => {
    m.sessionFindFirst.mockResolvedValue({ ...yearTwo, id: 'draft-1', createdAt: new Date('2026-08-20') })
    m.sessionCount.mockResolvedValue(0)
    m.rosterFindFirst.mockResolvedValue({ id: 'R-a', playerData: lastYear })

    await finalizeRosterAssignments('L1')

    const written = m.rosterUpdate.mock.calls[0]![0].data.playerData as Record<string, unknown>
    expect(written.starters).toEqual(['q1', 'r1'])
  })
})

describe('draftPicks keeps only players still on the roster (2026-11-15)', () => {
  it('REGRESSION: a player dropped or traded since last year leaves draftPicks when the rookie draft lands', () => {
    // r2 was traded away: gone from players and the lineup, still in last year's draftPicks.
    const traded = {
      ...lastYear,
      players: ['q1', 'r1'],
      lineup_sections: { ...lastYear.lineup_sections, bench: [] },
    }
    const out = addFollowUpDraftPlayers(traded, [{ playerId: 'rk1', playerName: 'Rookie One', position: 'RB', team: 'NYG' }], template as never)
    expect((out.draftPicks as Array<{ playerId: string }>).map((p) => p.playerId)).toEqual(['q1', 'r1', 'rk1'])
    expect(out.players).toEqual(['q1', 'r1', 'rk1'])
  })

  it('a roster with nothing to check against keeps its list, and a pick with no id is kept', () => {
    expect(stillRosteredDraftPicks({}, [{ playerId: 'x', playerName: 'X', position: 'RB' } as never])).toHaveLength(1)
    expect(stillRosteredDraftPicks({ players: ['a'] }, [{ playerId: null, playerName: 'No Id', position: 'K' } as never, { playerId: 'b', playerName: 'B', position: 'RB' } as never]))
      .toEqual([{ playerId: null, playerName: 'No Id', position: 'K' }])
  })
})

/*
 * 2026-11-24: an NFL league's startup college draft put every CFBD pick on the PRO bench, so a C2C or devy
 * team had no college player to start. Every college-tagged pick now joins the devy section.
 */
describe('college picks join the devy section, in any sport', () => {
  const base = () => ({ players: ['q1'], starters: ['q1'], lineup_sections: { starters: [{ id: 'q1', position: 'QB' }], bench: [], ir: [], taxi: [], devy: [] }, draftPicks: [{ playerId: 'q1', playerName: 'q1', position: 'QB' }] })
  it.each(['c2c_college', 'devy_pick'])('a CFBD %s pick lands in devy, not on the bench', (assetType) => {
    const out = addFollowUpDraftPlayers(base(), [{ playerId: '4433971', playerName: 'College QB', position: 'QB', team: 'Georgia', assetType } as never], null) as any
    expect(out.lineup_sections.devy.map((p: { id: string }) => p.id)).toEqual(['4433971'])
    expect(out.lineup_sections.bench).toEqual([])
  })
  it('[control] a pro rookie still joins the bench', () => {
    const out = addFollowUpDraftPlayers(base(), [{ playerId: 'r9', playerName: 'Rookie', position: 'RB', team: 'DAL', assetType: 'player' } as never], null) as any
    expect(out.lineup_sections.bench.map((p: { id: string }) => p.id)).toEqual(['r9'])
    expect(out.lineup_sections.devy).toEqual([])
  })
})

describe('imported and offseason roster safety', () => {
  it.each([null, template])('keeps flat and benched rosters on retry with %j', layout => {
    const rookies = [{playerId: 'rk', playerName: 'Rookie', position: 'RB'}]
    for (const roster of [
      { players: ['vet','ir','taxi','waiver'], starters: ['vet','0'], reserve: ['ir'], taxi: ['taxi'] },
      { players: ['vet','ir','taxi','waiver'], starters: [], lineup_sections: { starters: [], bench: ['vet'], ir: [{id:'ir'}], taxi: ['taxi'] } },
    ]) {
      const once = addFollowUpDraftPlayers(roster, rookies, layout as never)
      const twice = addFollowUpDraftPlayers(once, rookies, layout as never)
      for (const state of [once, twice]) {
        expect((state.players as string[]).slice().sort()).toEqual(['ir','rk','taxi','vet','waiver'])
        expect(state.starters).toEqual(roster.starters.length ? ['vet'] : [])
        expect(state.reserve).toEqual(['ir'])
        expect(state.taxi).toEqual(['taxi'])
        expect(state.draftPicks).toHaveLength(1)
      }
    }
  })
})

it('keeps released prospects off their former team despite stale flat slot mirrors', () => {
  const data = {
    players: ['vet'], devy: ['released'], taxi: ['cut'], reserve: ['gone'],
    lineup_sections: { starters: [], bench: ['vet'], ir: [], taxi: [], devy: [] },
  }
  const after = addFollowUpDraftPlayers(data, [{ playerId: 'new', playerName: 'New', position: 'RB' }], null)
  expect(after.players).toEqual(['vet', 'new'])
  expect((after.lineup_sections as { devy: unknown[] }).devy).toEqual([])
})
