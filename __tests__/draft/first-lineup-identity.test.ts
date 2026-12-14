import { beforeEach, expect, it, vi } from 'vitest'
import { finalizeRosterAssignments } from '@/lib/live-draft-engine/RosterAssignmentService'
import { matchDraftLineupIds } from '@/lib/live-draft-engine/resolveDraftLineupIds'
import { compareRosters } from '@/lib/season-week/checkLeagueWeek'

const db = vi.hoisted(() => ({
  draftSession: { findFirst: vi.fn(), count: vi.fn() },
  roster: { findFirst: vi.fn(), update: vi.fn() },
  sportsPlayer: { findMany: vi.fn() },
}))
vi.mock('@/lib/prisma', () => ({ prisma: db }))
vi.mock('@/lib/tournament/seasonDraftMutationGate', () => ({ isSeasonTournamentDraft: async () => false }))
vi.mock('@/lib/taxi/loadStartupTaxiRounds', () => ({ loadStartupTaxiRounds: async () => [] }))
vi.mock('@/lib/league/league-draft-template-payload', () => ({
  getLeagueDraftTemplatePayload: async () => ({ sport: 'NFL', template: { slots: [
    { slotName: 'RB', starterCount: 1, allowedPositions: ['RB'], slotOrder: 1 },
  ] } }),
}))

const pick = { playerName: 'Example Runner', position: 'RB', team: 'KC', playerId: null, assetType: 'player' }
const row = { sleeperId: '111', name: pick.playerName, team: 'Kansas City Chiefs', position: 'RB' }
const session = { id: 'draft', status: 'completed', sportType: 'NFL', sessionKind: 'live',
  picks: [{ ...pick, overall: 1, rosterId: 'a' },
    { ...pick, playerName: 'Other Runner', overall: 2, rosterId: 'b' }] }

beforeEach(() => {
  vi.clearAllMocks()
  db.draftSession.findFirst.mockResolvedValue(session)
  db.draftSession.count.mockResolvedValue(0)
  db.roster.findFirst.mockResolvedValue({ playerData: {} })
  db.sportsPlayer.findMany.mockResolvedValue([row, { ...row, name: 'Other Runner', sleeperId: '222' }])
})

it('uses one NFL registry read for the entire first fill and keeps the original audit records', async () => {
  await finalizeRosterAssignments('league')
  expect(db.sportsPlayer.findMany).toHaveBeenCalledTimes(1)
  expect(db.roster.update.mock.calls.map(([x]) => x.data.playerData.starters)).toEqual([['111'], ['222']])
  expect(db.roster.update.mock.calls[0]![0].data.playerData.draftPicks[0].playerId).toBeNull()
  expect(session.picks[0]?.playerId).toBeNull()
})

it('never restores an eliminated or manually cleared roster on replay', async () => {
  db.roster.findFirst.mockResolvedValue({ playerData: { players: [], starters: [], lineup_draft_session_id: 'draft' } })
  await finalizeRosterAssignments('league')
  expect(db.sportsPlayer.findMany).not.toHaveBeenCalled()
  expect(db.roster.update.mock.calls[0]![0].data.playerData.players).toEqual([])
})

it.each(['mock', 'import'])('does not resolve a %s session', async sessionKind => {
  db.draftSession.findFirst.mockResolvedValue({ ...session, sessionKind })
  await finalizeRosterAssignments('league')
  expect(db.sportsPlayer.findMany).not.toHaveBeenCalled()
})

it('requires agreed identity, team, position and exclusive ownership', () => {
  expect(matchDraftLineupIds([pick], [row, { ...row, team: 'KC' }]).get(pick)).toBe('111')
  expect(matchDraftLineupIds([pick], [row, { ...row, sleeperId: '222' }]).size).toBe(0)
  expect(matchDraftLineupIds([pick, { ...pick }], [row]).size).toBe(0)
  expect(matchDraftLineupIds([pick, { ...pick, playerId: '111' }], [row]).size).toBe(0)
  for (const change of [{ team: 'DEN' }, { position: 'WR' }, { name: 'Namesake' }, { sleeperId: 'draft:invalid' }]) {
    expect(matchDraftLineupIds([pick], [{ ...row, ...change }]).size).toBe(0)
  }
})

it('does not accept a duplicate scoring ID in place of a missing member', () => {
  const players = ['111', '111'].map(playerId => ({ playerId, slotType: 'bench' }))
  expect(compareRosters([{ players, legacyRoster: { playerData: { players: ['111','222'] } } }]))
    .toEqual({ mismatched: 1, noStarters: 1 })
})

it('keeps identified picks when registry reads fail', async () => {
  db.sportsPlayer.findMany.mockRejectedValueOnce(new Error('unavailable'))
  db.draftSession.findFirst.mockResolvedValueOnce({ ...session,
    picks: [...session.picks, { ...pick, playerId: '333', playerName: 'Known', rosterId: 'a', overall: 3 }] })
  await finalizeRosterAssignments('league')
  expect(db.roster.update.mock.calls[0]![0].data.playerData.starters).toEqual(['333'])
})

it('does not use Sleeper identifiers in a different sport', async () => {
  const { resolveDraftLineupIds } = await import('@/lib/live-draft-engine/resolveDraftLineupIds')
  expect((await resolveDraftLineupIds('NBA', [pick])).size).toBe(0)
  expect(db.sportsPlayer.findMany).not.toHaveBeenCalled()
})
